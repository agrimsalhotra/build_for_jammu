import { randomUUID } from "node:crypto";
import {
  CONTRACT_VERSION,
  SEED_CORRIDORS,
  SEED_FARE_SNAPSHOTS,
  SEED_STOPS,
  STREAM_NAMES,
  type DomainEvent,
  type GetCorridorCatalogResponse,
} from "@jammu/contracts";
import type { OpsRepository } from "../db/repository.js";
import {
  DisputeResolvedEventSchema,
  type ComplianceCheckResponse,
  type CorridorDemandHourlyRecord,
  type DisputeRecord,
  type DisputeResolvedEvent,
  type OpsConfig,
  type PatchVehicleComplianceInput,
  type ResolveDisputeRequest,
  type ShiftSummaryRecord,
  type UpsertVehicleComplianceInput,
  type VehicleComplianceRecord,
} from "../types.js";

export type OpsEventPublisher = (
  stream: string,
  event: DisputeResolvedEvent,
) => Promise<string>;

export class OpsService {
  constructor(
    private readonly repo: OpsRepository,
    private readonly publishEventFn?: OpsEventPublisher,
    private readonly config: OpsConfig = {
      port: 4004,
      telemetryUrl: "http://localhost:4002",
      cashVarianceThresholdRatio: 0.25,
      missedTapoutThresholdRatio: 0.2,
    },
  ) {}

  async handleDomainEvent(event: DomainEvent): Promise<boolean> {
    const firstTime = await this.repo.markEventProcessed(
      event.eventId,
      event.type,
    );
    if (!firstTime) {
      return false;
    }

    switch (event.type) {
      case "ShiftStarted": {
        await this.repo.upsertShiftStarted({
          shiftId: event.payload.shiftId,
          vehicleId: event.payload.vehicleId,
          corridorId: event.payload.corridorId,
          driverId: event.payload.driverId,
          conductorId: event.payload.conductorId,
          startedAt: event.occurredAt,
        });
        break;
      }
      case "ShiftEnded": {
        const updated = await this.repo.updateShiftEnded({
          shiftId: event.payload.shiftId,
          endedAt: event.occurredAt,
          totalCashPaise: event.payload.totalCashPaise,
          totalDigitalPaise: event.payload.totalDigitalPaise,
        });
        if (updated) {
          await this.evaluateShiftAnomaly(updated);
        }
        break;
      }
      case "TripBoarded": {
        const summary = await this.repo.recordTripBoarded({
          shiftId: event.payload.shiftId,
          vehicleId: event.payload.vehicleId,
          corridorId: event.payload.corridorId,
          originStopId: event.payload.originStopId,
          passengerCount: event.payload.passengerCount,
          occurredAt: event.occurredAt,
        });
        await this.evaluateShiftAnomaly(summary);
        break;
      }
      case "TripAlighted": {
        const summary = await this.repo.recordTripAlighted({
          shiftId: event.payload.shiftId,
          vehicleId: event.payload.vehicleId,
          corridorId: event.payload.corridorId,
          destinationStopId: event.payload.destinationStopId,
          passengerCount: event.payload.passengerCount,
          finalFarePaise: event.payload.finalFarePaise,
          occurredAt: event.occurredAt,
        });
        await this.evaluateShiftAnomaly(summary);
        break;
      }
      case "TripFallbackClosed": {
        const summary = await this.repo.recordTripFallbackClosed({
          shiftId: event.payload.shiftId,
          vehicleId: event.payload.vehicleId,
          corridorId: event.payload.corridorId,
          originStopId: event.payload.originStopId,
          passengerCount: event.payload.passengerCount,
          fallbackFarePaise: event.payload.fallbackFarePaise,
          occurredAt: event.occurredAt,
        });
        await this.evaluateShiftAnomaly(summary);
        break;
      }
      case "CashFareLogged": {
        const summary = await this.repo.recordCashFareLogged({
          shiftId: event.payload.shiftId,
          vehicleId: event.payload.vehicleId,
          corridorId: event.payload.corridorId,
          originStopId: event.payload.originStopId,
          passengerCount: event.payload.passengerCount,
          farePaise: event.payload.farePaise,
          occurredAt: event.occurredAt,
        });
        await this.evaluateShiftAnomaly(summary);
        break;
      }
      case "DisputeOpened": {
        await this.repo.upsertDisputeOpened({
          disputeId: event.payload.disputeId,
          tripId: event.payload.tripId,
          passengerId: event.payload.passengerId,
          claimedFarePaise: event.payload.claimedFarePaise,
          chargedFarePaise: event.payload.chargedFarePaise,
          reason: event.payload.reason,
          openedAt: event.occurredAt,
        });
        break;
      }
      case "LedgerHoldRequested":
      case "LedgerCaptureRequested":
        break;
    }

    return true;
  }

  private async evaluateShiftAnomaly(
    summary: ShiftSummaryRecord,
  ): Promise<void> {
    const reasons: string[] = [];

    const totalPassengers = summary.digitalPassengers + summary.cashPassengers;
    if (totalPassengers >= 5) {
      const cashShare = summary.cashPassengers / totalPassengers;
      const expectedCashPerTicket = 1500; // ₹15 baseline average per cash passenger
      const expectedCashPaise = summary.cashPassengers * expectedCashPerTicket;
      if (
        expectedCashPaise > 0 &&
        Math.abs(summary.cashRevenuePaise - expectedCashPaise) /
          expectedCashPaise >
          this.config.cashVarianceThresholdRatio
      ) {
        reasons.push(
          `Cash-to-headcount variance exceeded ${(this.config.cashVarianceThresholdRatio * 100).toFixed(0)}% threshold`,
        );
      } else if (cashShare > 0.85 && summary.digitalPassengers >= 3) {
        reasons.push("Unusually high cash-to-digital passenger ratio");
      }
    }

    if (
      summary.tripCount >= 4 &&
      summary.missedTapOuts / summary.tripCount >
        this.config.missedTapoutThresholdRatio
    ) {
      reasons.push(
        `Missed tap-out rate (${Math.round((summary.missedTapOuts / summary.tripCount) * 100)}%) exceeded threshold`,
      );
    }

    const anomalyFlag = reasons.length > 0;
    const anomalyReason = anomalyFlag ? reasons.join("; ") : null;
    if (
      anomalyFlag !== summary.anomalyFlag ||
      anomalyReason !== summary.anomalyReason
    ) {
      await this.repo.updateShiftAnomaly(
        summary.shiftId,
        anomalyFlag,
        anomalyReason,
      );
    }
  }

  async listShiftSummaries(corridorId?: string): Promise<ShiftSummaryRecord[]> {
    return this.repo.listShiftSummaries(corridorId);
  }

  async listCorridorDemand(
    corridorId?: string,
  ): Promise<CorridorDemandHourlyRecord[]> {
    return this.repo.listCorridorDemand(corridorId);
  }

  getCorridorCatalog(): GetCorridorCatalogResponse {
    return {
      corridors: SEED_CORRIDORS,
      stops: SEED_STOPS,
      fareSnapshots: SEED_FARE_SNAPSHOTS,
    };
  }

  async listVehicleCompliance(): Promise<VehicleComplianceRecord[]> {
    return this.repo.listVehicleCompliance();
  }

  async getVehicleCompliance(
    vehicleId: string,
  ): Promise<VehicleComplianceRecord | null> {
    return this.repo.getVehicleCompliance(vehicleId);
  }

  async upsertVehicleCompliance(
    vehicleId: string,
    input: UpsertVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord> {
    return this.repo.upsertVehicleCompliance(vehicleId, input);
  }

  async patchVehicleCompliance(
    vehicleId: string,
    input: PatchVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord | null> {
    return this.repo.patchVehicleCompliance(vehicleId, input);
  }

  async checkVehicleCompliance(
    vehicleId: string,
    asOf: Date = new Date(),
  ): Promise<ComplianceCheckResponse> {
    const record = await this.repo.getVehicleCompliance(vehicleId);
    const checkedAt = asOf.toISOString();

    if (!record) {
      return {
        vehicleId,
        eligibleToStartShift: false,
        blockingReasons: ["MISSING_COMPLIANCE_RECORD"],
        checkedAt,
      };
    }

    const blockingReasons: string[] = [];
    const checks: Array<[string, string]> = [
      [record.fitnessExpiry, "FITNESS_CERTIFICATE_EXPIRED"],
      [record.insuranceExpiry, "INSURANCE_EXPIRED"],
      [record.routePermitExpiry, "ROUTE_PERMIT_EXPIRED"],
      [record.crewKycExpiry, "CREW_KYC_EXPIRED"],
    ];

    for (const [isoDate, reason] of checks) {
      const expiryMs = Date.parse(isoDate);
      if (Number.isNaN(expiryMs) || expiryMs <= asOf.getTime()) {
        blockingReasons.push(reason);
      }
    }

    return {
      vehicleId,
      eligibleToStartShift: blockingReasons.length === 0,
      blockingReasons,
      checkedAt,
    };
  }

  async listDisputes(
    status?: "OPEN" | "APPROVED" | "REJECTED",
  ): Promise<DisputeRecord[]> {
    return this.repo.listDisputes(status);
  }

  async resolveDispute(
    disputeId: string,
    input: ResolveDisputeRequest,
  ): Promise<{
    dispute: DisputeRecord;
    emittedEvent: DisputeResolvedEvent | null;
  } | null> {
    const existingList = await this.repo.listDisputes();
    const existing = existingList.find((d) => d.disputeId === disputeId);
    if (!existing) return null;

    const status = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";
    const defaultRefund = Math.max(
      0,
      existing.chargedFarePaise - existing.claimedFarePaise,
    );
    const refundPaise =
      input.decision === "APPROVE"
        ? (input.refundPaise ?? defaultRefund)
        : 0;

    const resolvedAt = new Date().toISOString();
    const updated = await this.repo.resolveDispute({
      disputeId,
      status,
      refundPaise,
      resolutionNotes: input.resolutionNotes ?? null,
      resolvedBy: input.resolvedBy,
      resolvedAt,
    });
    if (!updated) return null;

    let emittedEvent: DisputeResolvedEvent | null = null;
    if (status === "APPROVED" && refundPaise > 0) {
      emittedEvent = DisputeResolvedEventSchema.parse({
        eventId: randomUUID(),
        occurredAt: resolvedAt,
        schemaVersion: CONTRACT_VERSION,
        type: "DisputeResolved",
        payload: {
          disputeId: updated.disputeId,
          tripId: updated.tripId,
          passengerId: updated.passengerId,
          refundPaise,
          ownerId: input.ownerId,
          idempotencyKey: `dispute-resolve:${updated.disputeId}`,
        },
      });
      if (this.publishEventFn) {
        await this.publishEventFn(STREAM_NAMES.OPS, emittedEvent);
      }
    }

    return { dispute: updated, emittedEvent };
  }
}

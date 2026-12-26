import type { DomainEvent } from "@jammu/contracts";
import type { CorridorMatcher } from "../geo/corridor-matcher.js";
import type { EtaPredictor } from "../eta/eta-predictor.js";
import type { HybridOccupancyEstimator } from "../occupancy/occupancy-estimator.js";
import type { VehicleStateStore } from "../state/vehicle-state-store.js";
import type { TrackArchiver } from "../archive/track-archiver.js";
import type { CorridorFanoutHub } from "../realtime/corridor-fanout.js";
import type {
  CorridorLiveResponse,
  CrewTelemetryPing,
  LiveCorridorVehicle,
  LiveVehicleState,
} from "../types.js";

export interface IngestPingResult {
  accepted: boolean;
  state: LiveVehicleState;
  occupancyScore: number;
  occupancyBadge: string;
}

export class TelemetryService {
  constructor(
    private readonly matcher: CorridorMatcher,
    private readonly stateStore: VehicleStateStore,
    private readonly etaPredictor: EtaPredictor,
    private readonly occupancyEstimator: HybridOccupancyEstimator,
    private readonly trackArchiver: TrackArchiver,
    private readonly fanoutHub: CorridorFanoutHub,
  ) {}

  async ingestPing(ping: CrewTelemetryPing): Promise<IngestPingResult> {
    const matched = this.matcher.snapToCorridor(
      ping.corridorId,
      ping.lat,
      ping.lon,
    );

    const nowIso = new Date().toISOString();
    const state: LiveVehicleState = {
      vehicleId: ping.vehicleId,
      shiftId: ping.shiftId,
      corridorId: ping.corridorId,
      rawLat: ping.lat,
      rawLon: ping.lon,
      lat: matched.snappedLat,
      lon: matched.snappedLon,
      speedKmh: ping.speedKmh,
      heading: ping.heading,
      distanceAlongCorridorMeters: matched.distanceAlongCorridorMeters,
      distanceToCorridorMeters: matched.distanceToCorridorMeters,
      segmentIndex: matched.segmentIndex,
      lastPassedStopId: matched.lastPassedStopId,
      nextStopId: matched.nextStopId,
      status: "LIVE",
      lastPingAt: ping.timestamp,
      updatedAt: nowIso,
      ...(ping.manualCrowdLevel
        ? { manualCrowdLevel: ping.manualCrowdLevel }
        : {}),
    };

    await this.stateStore.upsertVehicleState(state);

    if (ping.speedKmh > 0) {
      await this.etaPredictor.recordSpeedSample(
        ping.corridorId,
        matched.segmentIndex,
        ping.speedKmh,
        ping.timestamp,
      );
    }

    if (ping.manualCrowdLevel) {
      await this.occupancyEstimator.setManualCrowdLevel(
        ping.vehicleId,
        ping.manualCrowdLevel,
        ping.timestamp,
      );
    }

    this.trackArchiver.recordPoint(state);

    const occupancy = await this.occupancyEstimator.getVehicleOccupancy(
      ping.vehicleId,
    );

    const etas = await this.etaPredictor.predictUpcomingStopEtas(
      ping.corridorId,
      state.distanceAlongCorridorMeters,
      ping.timestamp,
      ping.speedKmh,
    );

    await this.fanoutHub.publishCorridorUpdate(ping.corridorId, {
      type: "VEHICLE_POSITION_UPDATED",
      corridorId: ping.corridorId,
      vehicle: {
        vehicleId: state.vehicleId,
        shiftId: state.shiftId,
        corridorId: state.corridorId,
        lat: state.lat,
        lon: state.lon,
        speedKmh: state.speedKmh,
        heading: state.heading,
        distanceAlongCorridorMeters: state.distanceAlongCorridorMeters,
        lastPassedStopId: state.lastPassedStopId,
        nextStopId: state.nextStopId,
        status: state.status,
        lastPingAt: state.lastPingAt,
        updatedAt: state.updatedAt,
        occupancyScore: occupancy.occupancyScore,
        occupancyBadge: occupancy.badge,
        etas,
      },
    });

    return {
      accepted: true,
      state,
      occupancyScore: occupancy.occupancyScore,
      occupancyBadge: occupancy.badge,
    };
  }

  async getCorridorLive(
    corridorId: string,
    nowMs: number = Date.now(),
  ): Promise<CorridorLiveResponse> {
    if (!this.matcher.getCorridor(corridorId)) {
      throw new Error(`Unknown corridor: ${corridorId}`);
    }

    const rawVehicles = await this.stateStore.listCorridorVehicles(corridorId);
    const nowIso = new Date(nowMs).toISOString();
    const vehicles: LiveCorridorVehicle[] = [];

    for (const rawState of rawVehicles) {
      const dr = this.matcher.projectDeadReckoning(rawState, nowMs);
      if (dr.expired) {
        continue;
      }
      const effectiveState = dr.state;
      const [occupancy, etas] = await Promise.all([
        this.occupancyEstimator.getVehicleOccupancy(effectiveState.vehicleId),
        this.etaPredictor.predictUpcomingStopEtas(
          corridorId,
          effectiveState.distanceAlongCorridorMeters,
          nowIso,
          effectiveState.speedKmh,
        ),
      ]);

      vehicles.push({
        vehicleId: effectiveState.vehicleId,
        shiftId: effectiveState.shiftId,
        corridorId: effectiveState.corridorId,
        lat: effectiveState.lat,
        lon: effectiveState.lon,
        speedKmh: effectiveState.speedKmh,
        heading: effectiveState.heading,
        distanceAlongCorridorMeters: effectiveState.distanceAlongCorridorMeters,
        lastPassedStopId: effectiveState.lastPassedStopId,
        nextStopId: effectiveState.nextStopId,
        status: effectiveState.status,
        lastPingAt: effectiveState.lastPingAt,
        updatedAt: effectiveState.updatedAt,
        occupancyScore: occupancy.occupancyScore,
        occupancyBadge: occupancy.badge,
        etas,
      });
    }

    return {
      corridorId,
      generatedAt: nowIso,
      activeVehicleCount: vehicles.length,
      vehicles,
    };
  }

  async handleDomainEvent(event: DomainEvent): Promise<void> {
    await this.occupancyEstimator.handleDomainEvent(event);
    if (event.type === "ShiftEnded") {
      await this.stateStore.removeVehicle(
        event.payload.corridorId,
        event.payload.vehicleId,
      );
    }
  }

  async flushArchives(): Promise<number> {
    return this.trackArchiver.flush();
  }
}

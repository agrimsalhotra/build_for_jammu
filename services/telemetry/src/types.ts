import { z } from "zod";

export const ManualCrowdLevelSchema = z.enum([
  "SEATS_AVAILABLE",
  "STANDING",
  "PACKED",
]);
export type ManualCrowdLevel = z.infer<typeof ManualCrowdLevelSchema>;

export const OccupancyBadgeSchema = ManualCrowdLevelSchema;
export type OccupancyBadge = z.infer<typeof OccupancyBadgeSchema>;

export const VehicleTrackingStatusSchema = z.enum(["LIVE", "ESTIMATED"]);
export type VehicleTrackingStatus = z.infer<typeof VehicleTrackingStatusSchema>;

export const CrewTelemetryPingSchema = z.object({
  vehicleId: z.string().min(1),
  shiftId: z.string().uuid(),
  corridorId: z.string().min(1),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  speedKmh: z.number().min(0).max(160).default(0),
  heading: z.number().min(0).max(360).default(0),
  timestamp: z.string().datetime(),
  manualCrowdLevel: ManualCrowdLevelSchema.optional(),
});
export type CrewTelemetryPing = z.infer<typeof CrewTelemetryPingSchema>;

export interface LiveVehicleState {
  vehicleId: string;
  shiftId: string;
  corridorId: string;
  rawLat: number;
  rawLon: number;
  lat: number;
  lon: number;
  speedKmh: number;
  heading: number;
  distanceAlongCorridorMeters: number;
  distanceToCorridorMeters: number;
  segmentIndex: number;
  lastPassedStopId: string;
  nextStopId: string | null;
  status: VehicleTrackingStatus;
  lastPingAt: string;
  updatedAt: string;
  manualCrowdLevel?: ManualCrowdLevel;
}

export interface StopEta {
  stopId: string;
  stopCode: string;
  stopName: string;
  distanceMeters: number;
  etaSeconds: number;
  etaMinutes: number;
}

export interface VehicleOccupancySummary {
  vehicleId: string;
  digitalHeadcount: number;
  cashHeadcount: number;
  estimatedHeadcount: number;
  capacity: number;
  manualCrowdLevel: ManualCrowdLevel | null;
  occupancyScore: number;
  badge: OccupancyBadge;
}

export interface LiveCorridorVehicle {
  vehicleId: string;
  shiftId: string;
  corridorId: string;
  lat: number;
  lon: number;
  speedKmh: number;
  heading: number;
  distanceAlongCorridorMeters: number;
  lastPassedStopId: string;
  nextStopId: string | null;
  status: VehicleTrackingStatus;
  lastPingAt: string;
  updatedAt: string;
  occupancyScore: number;
  occupancyBadge: OccupancyBadge;
  etas: StopEta[];
}

export interface CorridorLiveResponse {
  corridorId: string;
  generatedAt: string;
  activeVehicleCount: number;
  vehicles: LiveCorridorVehicle[];
}

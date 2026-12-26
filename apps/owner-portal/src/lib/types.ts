export type OccupancyBadge = "SEATS_AVAILABLE" | "STANDING" | "PACKED";

export interface LiveVehicle {
  vehicleId: string;
  registrationNumber: string;
  corridorId: string;
  corridorName: string;
  lat: number;
  lon: number;
  distanceAlongCorridorMeters: number;
  corridorTotalMeters: number;
  speedKmh: number;
  lastPassedStopName: string;
  nextStopName: string;
  etaNextStopMinutes: number;
  status: "LIVE" | "ESTIMATED";
  occupancyBadge: OccupancyBadge;
  occupancyScore: number;
}

export interface CorridorDemandRow {
  corridorId: string;
  corridorName: string;
  stopId: string;
  stopName: string;
  hourBucketIso: string;
  boardingsCount: number;
  alightingsCount: number;
  fallbackCount: number;
  cashBoardingsCount: number;
}

export interface ShiftSummary {
  shiftId: string;
  vehicleId: string;
  corridorId: string;
  driverId: string;
  conductorId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  tripCount: number;
  completedTripCount: number;
  missedTapOuts: number;
  digitalPassengers: number;
  digitalRevenuePaise: number;
  cashTicketCount: number;
  cashPassengers: number;
  cashRevenuePaise: number;
  anomalyFlag: boolean;
  anomalyReason: string | null;
}

export interface VehicleCompliance {
  vehicleId: string;
  registrationNumber: string;
  corridorId: string;
  driverId: string;
  conductorId: string;
  fitnessExpiry: string;
  insuranceExpiry: string;
  routePermitExpiry: string;
  crewKycExpiry: string;
  eligibleToStartShift: boolean;
  blockingReasons: string[];
}

export interface OwnerSettlementStatement {
  settlementId: string;
  shiftId: string;
  vehicleId: string;
  corridorName: string;
  grossDigitalPaise: number;
  ownerSharePaise: number;
  driverSharePaise: number;
  conductorSharePaise: number;
  unionLevyPaise: number;
  platformFeePaise: number;
  recordedCashPaise: number;
  settledAt: string;
}

export interface DisputeItem {
  disputeId: string;
  tripId: string;
  passengerId: string;
  claimedFarePaise: number;
  chargedFarePaise: number;
  reason: string;
  status: "OPEN" | "APPROVED" | "REJECTED";
  refundPaise: number;
  openedAt: string;
}

export interface DashboardPayload {
  mockMode: boolean;
  vehicles: LiveVehicle[];
  demand: CorridorDemandRow[];
  shifts: ShiftSummary[];
  compliance: VehicleCompliance[];
  settlements: OwnerSettlementStatement[];
  disputes: DisputeItem[];
}

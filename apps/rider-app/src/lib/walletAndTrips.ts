import {
  OpenDisputeRequestSchema,
  OpenDisputeResponseSchema,
  WalletBalanceResponseSchema,
  type OpenDisputeResponse,
  type WalletBalanceResponse,
} from "@jammu/contracts";

export type OccupancyBadge = "Seats" | "Standing" | "Packed";

export interface LiveMatadorArrival {
  vehicleId: string;
  registrationNumber: string;
  corridorId: string;
  shiftId: string;
  lastPassedStopId: string;
  lastPassedStopName: string;
  nextStopId: string;
  nextStopName: string;
  etaMinutes: number;
  occupancyBadge: OccupancyBadge;
  isEstimatedDeadReckoning?: boolean;
  lat?: number;
  lon?: number;
  distanceAlongCorridorMeters?: number;
}

export interface ActiveTrip {
  tripId: string;
  vehicleId: string;
  registrationNumber: string;
  shiftId: string;
  corridorId: string;
  originStopId: string;
  originStopName: string;
  totalBoardedCount: number;
  remainingCount: number;
  heldPaise: number;
  ruleVersionId: string;
  boardedAt: string;
}

export type TripHistoryStatus =
  | "SETTLED"
  | "ALIGHTED"
  | "PENDING_SYNC"
  | "TIMEOUT_FALLBACK"
  | "DISPUTED";

export interface TripHistoryItem {
  tripId: string;
  vehicleId: string;
  registrationNumber: string;
  corridorId: string;
  originStopName: string;
  destinationStopName: string | null;
  passengerCount: number;
  chargedPaise: number;
  status: TripHistoryStatus;
  boardedAt: string;
  endedAt: string;
  disputeId?: string;
}

export function mapOccupancyToBadge(raw: string | undefined | null): OccupancyBadge {
  if (raw === "PACKED" || raw === "Packed") return "Packed";
  if (raw === "STANDING" || raw === "Standing") return "Standing";
  return "Seats";
}

export async function fetchWalletBalance(
  apiBaseUrl: string,
  riderId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<WalletBalanceResponse> {
  const res = await fetchImpl(`${apiBaseUrl}/api/ledger/wallets/${encodeURIComponent(riderId)}/balance`);
  if (!res.ok) {
    throw new Error(`Failed to load wallet balance: HTTP ${res.status}`);
  }
  return WalletBalanceResponseSchema.parse(await res.json());
}

export async function topUpWallet(
  apiBaseUrl: string,
  riderId: string,
  amountPaise: number,
  fetchImpl: typeof fetch = fetch,
): Promise<WalletBalanceResponse> {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
    throw new Error("Top-up amount must be a positive integer in paise.");
  }
  const res = await fetchImpl(`${apiBaseUrl}/api/ledger/wallets/${encodeURIComponent(riderId)}/topup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      amountPaise,
      upiRef: `UPI-${Date.now()}`,
    }),
  });
  if (!res.ok) {
    throw new Error(`Top-up failed: HTTP ${res.status}`);
  }
  return WalletBalanceResponseSchema.parse(await res.json());
}

export async function submitTripDispute(
  apiBaseUrl: string,
  input: {
    tripId: string;
    passengerId: string;
    claimedFarePaise: number;
    reason: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<OpenDisputeResponse> {
  const body = OpenDisputeRequestSchema.parse(input);
  const res = await fetchImpl(
    `${apiBaseUrl}/api/ticketing/trips/${encodeURIComponent(input.tripId)}/dispute`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) {
    throw new Error(`Dispute submission failed: HTTP ${res.status}`);
  }
  return OpenDisputeResponseSchema.parse(await res.json());
}

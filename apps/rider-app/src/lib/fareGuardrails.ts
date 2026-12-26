import type { FareRuleSnapshot } from "@jammu/contracts";
import {
  calculateFairOrMaxFallback,
  type FareResult,
} from "./fareInternal.js";

export type { FareResult };

export function findSnapshotForCorridor(
  snapshots: readonly FareRuleSnapshot[],
  corridorId: string,
): FareRuleSnapshot | undefined {
  return snapshots.find((s) => s.corridorId === corridorId);
}

export function computePreBoardingEstimate(input: {
  corridorId: string;
  originStopId: string;
  destinationStopId?: string | null;
  passengerCount: number;
  snapshots: readonly FareRuleSnapshot[];
}): FareResult {
  const snapshot = findSnapshotForCorridor(input.snapshots, input.corridorId);
  if (!snapshot) {
    throw new Error(`No cached fare rules for corridor ${input.corridorId}`);
  }
  return calculateFairOrMaxFallback({
    corridorId: input.corridorId,
    originStopId: input.originStopId,
    destinationStopId: input.destinationStopId ?? null,
    passengerCount: input.passengerCount,
    ruleSnapshot: snapshot,
  });
}

export interface LocalBalanceCheckResult {
  allowed: boolean;
  requiredHoldPaise: number;
  availablePaise: number;
  shortfallPaise: number;
  ruleVersionId: string;
  reason?: string;
}

/**
 * Enforces that the rider's cached available wallet balance covers the
 * maximum corridor fare slab * group size before confirming offline boarding.
 */
export function checkLocalBoardingBalance(input: {
  availablePaise: number;
  corridorId: string;
  originStopId: string;
  passengerCount: number;
  snapshots: readonly FareRuleSnapshot[];
}): LocalBalanceCheckResult {
  const maxHold = computePreBoardingEstimate({
    corridorId: input.corridorId,
    originStopId: input.originStopId,
    destinationStopId: null,
    passengerCount: input.passengerCount,
    snapshots: input.snapshots,
  });

  const shortfallPaise = Math.max(0, maxHold.totalFarePaise - input.availablePaise);
  if (shortfallPaise > 0) {
    return {
      allowed: false,
      requiredHoldPaise: maxHold.totalFarePaise,
      availablePaise: input.availablePaise,
      shortfallPaise,
      ruleVersionId: maxHold.ruleVersionId,
      reason: `Insufficient balance. Need ₹${(maxHold.totalFarePaise / 100).toFixed(0)} hold for ${input.passengerCount} rider(s), available ₹${(input.availablePaise / 100).toFixed(0)}.`,
    };
  }

  return {
    allowed: true,
    requiredHoldPaise: maxHold.totalFarePaise,
    availablePaise: input.availablePaise,
    shortfallPaise: 0,
    ruleVersionId: maxHold.ruleVersionId,
  };
}

export function computeTapOutEstimate(input: {
  corridorId: string;
  originStopId: string;
  destinationStopId: string;
  exitingCount: number;
  snapshots: readonly FareRuleSnapshot[];
}): FareResult {
  return computePreBoardingEstimate({
    corridorId: input.corridorId,
    originStopId: input.originStopId,
    destinationStopId: input.destinationStopId,
    passengerCount: input.exitingCount,
    snapshots: input.snapshots,
  });
}

import {
  calculateFare,
  calculateFallbackMaxFare,
  type CalculateFareInput,
  type CalculateFareResult,
} from "@jammu/fare-engine";

export type FareResult = CalculateFareResult;

export function calculateFairOrMaxFallback(input: CalculateFareInput): CalculateFareResult {
  if (input.destinationStopId) {
    return calculateFare(input);
  }
  return calculateFallbackMaxFare({
    corridorId: input.corridorId,
    originStopId: input.originStopId,
    passengerCount: input.passengerCount,
    ruleSnapshot: input.ruleSnapshot,
  });
}

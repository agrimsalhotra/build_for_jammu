export interface FareStop {
  id: string;
  corridorId: string;
  sequenceOrder: number;
}

export interface FareSlab {
  id: string;
  corridorId: string;
  ruleVersionId: string;
  minStops: number;
  maxStops: number;
  farePaise: number;
}

export interface FareRuleSnapshotInput {
  ruleVersionId: string;
  corridorId: string;
  stops: readonly FareStop[];
  slabs: readonly FareSlab[];
}

export interface CalculateFareInput {
  corridorId: string;
  originStopId: string;
  destinationStopId?: string | null;
  passengerCount: number;
  ruleSnapshot: FareRuleSnapshotInput;
}

export interface CalculateFareResult {
  corridorId: string;
  ruleVersionId: string;
  originStopId: string;
  destinationStopId: string | null;
  stopsTraveled: number;
  unitFarePaise: number;
  passengerCount: number;
  totalFarePaise: number;
  appliedSlabId: string;
  isFallbackMaxSlab: boolean;
}

export class FareCalculationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FareCalculationError";
  }
}

function getMaxFareSlab(slabs: readonly FareSlab[]): FareSlab {
  let maxSlab = slabs[0]!;
  for (let i = 1; i < slabs.length; i++) {
    const candidate = slabs[i]!;
    if (
      candidate.farePaise > maxSlab.farePaise ||
      (candidate.farePaise === maxSlab.farePaise && candidate.maxStops > maxSlab.maxStops)
    ) {
      maxSlab = candidate;
    }
  }
  return maxSlab;
}

/**
 * Deterministically computes matador fare in integer paise for a single passenger
 * or a group, supporting both forward/reverse corridor travel and fallback max-slab
 * calculation when no destination stop is available.
 */
export function calculateFare(input: CalculateFareInput): CalculateFareResult {
  const { corridorId, originStopId, destinationStopId, passengerCount, ruleSnapshot } = input;

  if (!Number.isInteger(passengerCount) || passengerCount < 1) {
    throw new FareCalculationError(`Invalid passengerCount: ${passengerCount}`);
  }

  if (ruleSnapshot.corridorId !== corridorId) {
    throw new FareCalculationError(
      `Corridor mismatch: expected ${corridorId}, got ${ruleSnapshot.corridorId}`,
    );
  }

  const corridorSlabs = ruleSnapshot.slabs.filter((s) => s.corridorId === corridorId);
  if (corridorSlabs.length === 0) {
    throw new FareCalculationError(`No fare slabs configured for corridor ${corridorId}`);
  }

  const originStop = ruleSnapshot.stops.find(
    (s) => s.id === originStopId && s.corridorId === corridorId,
  );
  if (!originStop) {
    throw new FareCalculationError(
      `Origin stop ${originStopId} not found in corridor ${corridorId}`,
    );
  }

  if (destinationStopId === undefined || destinationStopId === null) {
    const maxSlab = getMaxFareSlab(corridorSlabs);
    return {
      corridorId,
      ruleVersionId: ruleSnapshot.ruleVersionId,
      originStopId,
      destinationStopId: null,
      stopsTraveled: maxSlab.maxStops,
      unitFarePaise: maxSlab.farePaise,
      passengerCount,
      totalFarePaise: maxSlab.farePaise * passengerCount,
      appliedSlabId: maxSlab.id,
      isFallbackMaxSlab: true,
    };
  }

  const destinationStop = ruleSnapshot.stops.find(
    (s) => s.id === destinationStopId && s.corridorId === corridorId,
  );
  if (!destinationStop) {
    throw new FareCalculationError(
      `Destination stop ${destinationStopId} not found in corridor ${corridorId}`,
    );
  }

  const stopsTraveled = Math.abs(destinationStop.sequenceOrder - originStop.sequenceOrder);
  const matchedSlab = corridorSlabs.find(
    (s) => stopsTraveled >= s.minStops && stopsTraveled <= s.maxStops,
  );

  if (!matchedSlab) {
    const maxSlab = getMaxFareSlab(corridorSlabs);
    return {
      corridorId,
      ruleVersionId: ruleSnapshot.ruleVersionId,
      originStopId,
      destinationStopId,
      stopsTraveled,
      unitFarePaise: maxSlab.farePaise,
      passengerCount,
      totalFarePaise: maxSlab.farePaise * passengerCount,
      appliedSlabId: maxSlab.id,
      isFallbackMaxSlab: true,
    };
  }

  return {
    corridorId,
    ruleVersionId: ruleSnapshot.ruleVersionId,
    originStopId,
    destinationStopId,
    stopsTraveled,
    unitFarePaise: matchedSlab.farePaise,
    passengerCount,
    totalFarePaise: matchedSlab.farePaise * passengerCount,
    appliedSlabId: matchedSlab.id,
    isFallbackMaxSlab: false,
  };
}

/**
 * Computes the maximum possible fare (used for boarding wallet holds and fallback closures).
 */
export function calculateFallbackMaxFare(
  input: Omit<CalculateFareInput, "destinationStopId">,
): CalculateFareResult {
  return calculateFare({
    ...input,
    destinationStopId: null,
  });
}

import { describe, expect, it } from "vitest";
import {
  FareCalculationError,
  calculateFallbackMaxFare,
  calculateFare,
  type FareRuleSnapshotInput,
} from "./index.js";

const snapshot: FareRuleSnapshotInput = {
  ruleVersionId: "v1-2026-12",
  corridorId: "corr-jnp-bkc",
  stops: [
    { id: "stop-0", corridorId: "corr-jnp-bkc", sequenceOrder: 0 },
    { id: "stop-1", corridorId: "corr-jnp-bkc", sequenceOrder: 1 },
    { id: "stop-2", corridorId: "corr-jnp-bkc", sequenceOrder: 2 },
    { id: "stop-3", corridorId: "corr-jnp-bkc", sequenceOrder: 3 },
    { id: "stop-4", corridorId: "corr-jnp-bkc", sequenceOrder: 4 },
    { id: "stop-5", corridorId: "corr-jnp-bkc", sequenceOrder: 5 },
    { id: "stop-9", corridorId: "corr-jnp-bkc", sequenceOrder: 9 },
  ],
  slabs: [
    { id: "slab-1", corridorId: "corr-jnp-bkc", ruleVersionId: "v1-2026-12", minStops: 0, maxStops: 2, farePaise: 1000 },
    { id: "slab-2", corridorId: "corr-jnp-bkc", ruleVersionId: "v1-2026-12", minStops: 3, maxStops: 4, farePaise: 1500 },
    { id: "slab-3", corridorId: "corr-jnp-bkc", ruleVersionId: "v1-2026-12", minStops: 5, maxStops: 6, farePaise: 2000 },
    { id: "slab-4", corridorId: "corr-jnp-bkc", ruleVersionId: "v1-2026-12", minStops: 7, maxStops: 7, farePaise: 2000 },
  ],
};

describe("@jammu/fare-engine", () => {
  it("calculates exact fare for single passenger in forward direction", () => {
    const res = calculateFare({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-0",
      destinationStopId: "stop-3",
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });
    expect(res).toEqual({
      corridorId: "corr-jnp-bkc",
      ruleVersionId: "v1-2026-12",
      originStopId: "stop-0",
      destinationStopId: "stop-3",
      stopsTraveled: 3,
      unitFarePaise: 1500,
      passengerCount: 1,
      totalFarePaise: 1500,
      appliedSlabId: "slab-2",
      isFallbackMaxSlab: false,
    });
  });

  it("calculates symmetric fare in reverse direction and group fare", () => {
    const res = calculateFare({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-5",
      destinationStopId: "stop-0",
      passengerCount: 3,
      ruleSnapshot: snapshot,
    });
    expect(res.stopsTraveled).toBe(5);
    expect(res.unitFarePaise).toBe(2000);
    expect(res.totalFarePaise).toBe(6000);
    expect(res.appliedSlabId).toBe("slab-3");
    expect(res.isFallbackMaxSlab).toBe(false);
  });

  it("computes fallback max-slab when destinationStopId is omitted", () => {
    const res = calculateFallbackMaxFare({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-1",
      passengerCount: 2,
      ruleSnapshot: snapshot,
    });
    expect(res.isFallbackMaxSlab).toBe(true);
    expect(res.destinationStopId).toBeNull();
    expect(res.unitFarePaise).toBe(2000);
    expect(res.totalFarePaise).toBe(4000);
    expect(res.appliedSlabId).toBe("slab-4");
  });

  it("falls back to max slab when stopsTraveled exceeds configured slabs", () => {
    const res = calculateFare({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-0",
      destinationStopId: "stop-9",
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });
    expect(res.isFallbackMaxSlab).toBe(true);
    expect(res.stopsTraveled).toBe(9);
    expect(res.appliedSlabId).toBe("slab-4");
  });

  it("throws FareCalculationError on invalid inputs", () => {
    expect(() =>
      calculateFare({
        corridorId: "corr-jnp-bkc",
        originStopId: "stop-0",
        destinationStopId: "stop-1",
        passengerCount: 0,
        ruleSnapshot: snapshot,
      }),
    ).toThrow(FareCalculationError);

    expect(() =>
      calculateFare({
        corridorId: "other-corridor",
        originStopId: "stop-0",
        destinationStopId: "stop-1",
        passengerCount: 1,
        ruleSnapshot: snapshot,
      }),
    ).toThrow(FareCalculationError);

    expect(() =>
      calculateFare({
        corridorId: "corr-jnp-bkc",
        originStopId: "stop-0",
        destinationStopId: "stop-1",
        passengerCount: 1,
        ruleSnapshot: { ...snapshot, slabs: [] },
      }),
    ).toThrow(FareCalculationError);

    expect(() =>
      calculateFare({
        corridorId: "corr-jnp-bkc",
        originStopId: "missing-stop",
        destinationStopId: "stop-1",
        passengerCount: 1,
        ruleSnapshot: snapshot,
      }),
    ).toThrow(FareCalculationError);

    expect(() =>
      calculateFare({
        corridorId: "corr-jnp-bkc",
        originStopId: "stop-0",
        destinationStopId: "missing-dest",
        passengerCount: 1,
        ruleSnapshot: snapshot,
      }),
    ).toThrow(FareCalculationError);
  });
});

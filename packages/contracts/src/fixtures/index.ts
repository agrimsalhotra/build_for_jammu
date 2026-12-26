import rawCorridors from "./corridors.json" with { type: "json" };
import {
  CorridorSchema,
  FareRuleSnapshotSchema,
  FareSlabRuleSchema,
  HubStopSchema,
  type Corridor,
  type FareRuleSnapshot,
  type FareSlabRule,
  type HubStop,
} from "../domain.js";

export const SEED_CORRIDORS: Corridor[] = rawCorridors.corridors.map((c) =>
  CorridorSchema.parse(c),
);

export const SEED_STOPS: HubStop[] = rawCorridors.stops.map((s) =>
  HubStopSchema.parse(s),
);

export const SEED_SLABS: FareSlabRule[] = rawCorridors.slabs.map((r) =>
  FareSlabRuleSchema.parse(r),
);

export const SEED_FARE_SNAPSHOTS: FareRuleSnapshot[] = SEED_CORRIDORS.map((corridor) => {
  const stops = SEED_STOPS.filter((s) => s.corridorId === corridor.id);
  const slabs = SEED_SLABS.filter((r) => r.corridorId === corridor.id);
  const firstSlab = slabs[0];
  if (!firstSlab) {
    throw new Error(`Missing slabs for corridor ${corridor.id}`);
  }
  return FareRuleSnapshotSchema.parse({
    ruleVersionId: firstSlab.ruleVersionId,
    corridorId: corridor.id,
    effectiveFrom: firstSlab.effectiveFrom,
    stops,
    slabs,
  });
});

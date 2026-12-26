import { MOCK_DASHBOARD_DATA } from "./mock-data";
import type { DashboardPayload, DisputeItem } from "./types";

export const IS_MOCK_MODE =
  process.env.NEXT_PUBLIC_MOCK_MODE === "true" ||
  process.env.MOCK_MODE === "true";

const OPS_URL = process.env.NEXT_PUBLIC_OPS_URL ?? "http://localhost:4004";

export async function loadDashboardData(): Promise<DashboardPayload> {
  if (IS_MOCK_MODE) {
    return structuredClone(MOCK_DASHBOARD_DATA);
  }

  try {
    const [shiftsRes, demandRes, complianceRes, disputesRes] = await Promise.all([
      fetch(`${OPS_URL}/shifts/summaries`),
      fetch(`${OPS_URL}/corridors/demand`),
      fetch(`${OPS_URL}/compliance/vehicles`),
      fetch(`${OPS_URL}/disputes`),
    ]);

    if (!shiftsRes.ok || !complianceRes.ok || !disputesRes.ok) {
      return structuredClone(MOCK_DASHBOARD_DATA);
    }

    const shiftsJson = (await shiftsRes.json()) as {
      summaries?: DashboardPayload["shifts"];
    };
    const demandJson = demandRes.ok
      ? ((await demandRes.json()) as {
          demand?: DashboardPayload["demand"];
        })
      : { demand: [] };
    const complianceJson = (await complianceRes.json()) as {
      vehicles?: Array<
        Omit<
          DashboardPayload["compliance"][number],
          "eligibleToStartShift" | "blockingReasons"
        >
      >;
    };
    const disputesJson = (await disputesRes.json()) as {
      disputes?: DisputeItem[];
    };

    const nowMs = Date.now();
    const compliance = (complianceJson.vehicles ?? []).map((v) => {
      const blockingReasons: string[] = [];
      if (Date.parse(v.fitnessExpiry) <= nowMs)
        blockingReasons.push("FITNESS_CERTIFICATE_EXPIRED");
      if (Date.parse(v.insuranceExpiry) <= nowMs)
        blockingReasons.push("INSURANCE_EXPIRED");
      if (Date.parse(v.routePermitExpiry) <= nowMs)
        blockingReasons.push("ROUTE_PERMIT_EXPIRED");
      if (Date.parse(v.crewKycExpiry) <= nowMs)
        blockingReasons.push("CREW_KYC_EXPIRED");
      return {
        ...v,
        eligibleToStartShift: blockingReasons.length === 0,
        blockingReasons,
      };
    });

    return {
      mockMode: false,
      vehicles: MOCK_DASHBOARD_DATA.vehicles,
      demand: demandJson.demand ?? [],
      shifts: shiftsJson.summaries ?? [],
      compliance,
      settlements: MOCK_DASHBOARD_DATA.settlements,
      disputes: disputesJson.disputes ?? [],
    };
  } catch {
    return structuredClone(MOCK_DASHBOARD_DATA);
  }
}

export async function resolveDisputeRequest(
  disputeId: string,
  decision: "APPROVE" | "REJECT",
  refundPaise: number,
): Promise<{ ok: boolean }> {
  if (IS_MOCK_MODE) {
    return { ok: true };
  }
  const res = await fetch(`${OPS_URL}/disputes/${disputeId}/resolve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      decision,
      refundPaise,
      resolvedBy: "owner-portal",
    }),
  });
  return { ok: res.ok };
}

export function formatRupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

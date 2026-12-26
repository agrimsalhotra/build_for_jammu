"use client";

import type { VehicleCompliance } from "@/lib/types";
import { ShieldAlert, ShieldCheck } from "lucide-react";

function getTrafficLight(isoDate: string): {
  label: string;
  classes: string;
} {
  const daysLeft = Math.ceil(
    (Date.parse(isoDate) - Date.now()) / (1000 * 60 * 60 * 24),
  );
  const formatted = new Date(isoDate).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  if (Number.isNaN(daysLeft) || daysLeft <= 0) {
    return {
      label: `EXPIRED (${formatted})`,
      classes: "bg-rose-100 text-rose-800 border-rose-200",
    };
  }
  if (daysLeft <= 30) {
    return {
      label: `${daysLeft}d left (${formatted})`,
      classes: "bg-amber-100 text-amber-800 border-amber-200",
    };
  }
  return {
    label: formatted,
    classes: "bg-emerald-100 text-emerald-800 border-emerald-200",
  };
}

export function ComplianceView({
  compliance,
}: {
  compliance: VehicleCompliance[];
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Compliance & Route Permits
        </h2>
        <p className="text-sm text-slate-500">
          Traffic-light expiry status for Fitness Certificate, Insurance, Route
          Permit, and Crew KYC
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <th className="py-2.5 pr-4">Vehicle / Crew</th>
              <th className="py-2.5 pr-4">Fitness Cert</th>
              <th className="py-2.5 pr-4">Insurance</th>
              <th className="py-2.5 pr-4">Route Permit</th>
              <th className="py-2.5 pr-4">Crew KYC</th>
              <th className="py-2.5">Shift Eligibility</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {compliance.map((v) => {
              const cells = [
                getTrafficLight(v.fitnessExpiry),
                getTrafficLight(v.insuranceExpiry),
                getTrafficLight(v.routePermitExpiry),
                getTrafficLight(v.crewKycExpiry),
              ];
              return (
                <tr key={v.vehicleId}>
                  <td className="py-3 pr-4">
                    <div className="font-semibold text-slate-900">
                      {v.registrationNumber}
                    </div>
                    <div className="text-xs text-slate-500">
                      {v.driverId} · {v.conductorId}
                    </div>
                  </td>
                  {cells.map((c, idx) => (
                    <td key={idx} className="py-3 pr-4">
                      <span
                        className={`inline-block rounded-md border px-2 py-0.5 text-xs font-medium ${c.classes}`}
                      >
                        {c.label}
                      </span>
                    </td>
                  ))}
                  <td className="py-3">
                    {v.eligibleToStartShift ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        ELIGIBLE
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        BLOCKED ({v.blockingReasons.join(", ")})
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

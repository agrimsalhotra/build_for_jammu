"use client";

import { formatRupees } from "@/lib/api";
import type { ShiftSummary } from "@/lib/types";
import { AlertTriangle, CheckCircle2 } from "lucide-react";

export function ReconciliationView({ shifts }: { shifts: ShiftSummary[] }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Shift Reconciliation Audit
        </h2>
        <p className="text-sm text-slate-500">
          Side-by-side digital fares vs. conductor-logged cash fares, missed
          tap-out rates, and automated variance anomalies
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <th className="py-2.5 pr-4">Vehicle / Crew</th>
              <th className="py-2.5 pr-4">Status</th>
              <th className="py-2.5 pr-4 text-right">Digital Trips</th>
              <th className="py-2.5 pr-4 text-right">Digital Revenue</th>
              <th className="py-2.5 pr-4 text-right">Cash Pax</th>
              <th className="py-2.5 pr-4 text-right">Cash Logged</th>
              <th className="py-2.5 pr-4 text-right">Missed Tap-Outs</th>
              <th className="py-2.5">Audit Flag</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shifts.map((s) => {
              const missedRate =
                s.tripCount > 0
                  ? Math.round((s.missedTapOuts / s.tripCount) * 100)
                  : 0;
              return (
                <tr
                  key={s.shiftId}
                  className={s.anomalyFlag ? "bg-rose-50/50" : undefined}
                >
                  <td className="py-3 pr-4">
                    <div className="font-semibold text-slate-900">
                      {s.vehicleId}
                    </div>
                    <div className="text-xs text-slate-500">
                      {s.driverId} · {s.conductorId}
                    </div>
                  </td>
                  <td className="py-3 pr-4">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        s.status === "ACTIVE"
                          ? "bg-blue-100 text-blue-800"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {s.status}
                    </span>
                  </td>
                  <td className="py-3 pr-4 text-right font-mono">
                    {s.tripCount} ({s.digitalPassengers} pax)
                  </td>
                  <td className="py-3 pr-4 text-right font-mono font-semibold text-emerald-700">
                    {formatRupees(s.digitalRevenuePaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono">
                    {s.cashPassengers}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono font-semibold text-slate-800">
                    {formatRupees(s.cashRevenuePaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono">
                    <span
                      className={
                        missedRate > 20
                          ? "font-semibold text-rose-700"
                          : "text-slate-600"
                      }
                    >
                      {s.missedTapOuts} ({missedRate}%)
                    </span>
                  </td>
                  <td className="py-3">
                    {s.anomalyFlag ? (
                      <div className="flex items-start gap-1.5 text-xs text-rose-700">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{s.anomalyReason ?? "Variance flagged"}</span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" />
                        Clean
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

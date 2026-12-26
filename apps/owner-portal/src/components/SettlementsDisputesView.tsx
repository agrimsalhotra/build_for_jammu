"use client";

import { formatRupees } from "@/lib/api";
import type { DisputeItem, OwnerSettlementStatement } from "@/lib/types";
import { Check, X } from "lucide-react";

export function SettlementsDisputesView({
  settlements,
  disputes,
  onResolveDispute,
}: {
  settlements: OwnerSettlementStatement[];
  disputes: DisputeItem[];
  onResolveDispute: (
    disputeId: string,
    decision: "APPROVE" | "REJECT",
    refundPaise: number,
  ) => Promise<void>;
}) {
  return (
    <div className="space-y-6">
      {/* Payout Split Breakdown */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-slate-900">
            End-of-Day Settlement Split Breakdown
          </h2>
          <p className="text-sm text-slate-500">
            Digital escrow splits (55% Owner · 20% Driver · 15% Conductor · 5%
            Union Levy · 5% Platform) alongside recorded crew cash
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2.5 pr-4">Vehicle / Corridor</th>
                <th className="py-2.5 pr-4 text-right">Gross Digital</th>
                <th className="py-2.5 pr-4 text-right">Owner (55%)</th>
                <th className="py-2.5 pr-4 text-right">Driver (20%)</th>
                <th className="py-2.5 pr-4 text-right">Conductor (15%)</th>
                <th className="py-2.5 pr-4 text-right">Union (5%)</th>
                <th className="py-2.5 pr-4 text-right">Platform (5%)</th>
                <th className="py-2.5 text-right">Crew Cash Audit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settlements.map((s) => (
                <tr key={s.settlementId}>
                  <td className="py-3 pr-4">
                    <div className="font-semibold text-slate-900">
                      {s.vehicleId}
                    </div>
                    <div className="text-xs text-slate-500">
                      {s.corridorName}
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-right font-mono font-semibold">
                    {formatRupees(s.grossDigitalPaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono font-semibold text-blue-700">
                    {formatRupees(s.ownerSharePaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono">
                    {formatRupees(s.driverSharePaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono">
                    {formatRupees(s.conductorSharePaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono">
                    {formatRupees(s.unionLevyPaise)}
                  </td>
                  <td className="py-3 pr-4 text-right font-mono text-slate-500">
                    {formatRupees(s.platformFeePaise)}
                  </td>
                  <td className="py-3 text-right font-mono text-slate-800">
                    {formatRupees(s.recordedCashPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Dispute Queue */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h3 className="text-base font-semibold text-slate-900">
            Fallback Fare Dispute Queue
          </h3>
          <p className="text-sm text-slate-500">
            Approving emits a DisputeResolved refund event to the financial
            ledger
          </p>
        </div>

        <div className="space-y-3">
          {disputes.map((d) => {
            const suggestedRefund = Math.max(
              0,
              d.chargedFarePaise - d.claimedFarePaise,
            );
            return (
              <div
                key={d.disputeId}
                className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {d.passengerId}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        d.status === "OPEN"
                          ? "bg-amber-100 text-amber-800"
                          : d.status === "APPROVED"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{d.reason}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Charged:{" "}
                    <span className="font-mono font-semibold text-slate-800">
                      {formatRupees(d.chargedFarePaise)}
                    </span>{" "}
                    · Claimed:{" "}
                    <span className="font-mono font-semibold text-slate-800">
                      {formatRupees(d.claimedFarePaise)}
                    </span>{" "}
                    · Suggested Refund:{" "}
                    <span className="font-mono font-semibold text-blue-700">
                      {formatRupees(suggestedRefund)}
                    </span>
                  </p>
                </div>

                {d.status === "OPEN" ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void onResolveDispute(
                          d.disputeId,
                          "APPROVE",
                          suggestedRefund,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Approve Refund
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void onResolveDispute(d.disputeId, "REJECT", 0)
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                ) : (
                  <div className="text-xs font-medium text-slate-600">
                    Refunded: {formatRupees(d.refundPaise)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

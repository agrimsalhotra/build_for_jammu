"use client";

import { useEffect, useState } from "react";
import {
  formatRupees,
  loadDashboardData,
  resolveDisputeRequest,
} from "@/lib/api";
import type { DashboardPayload } from "@/lib/types";
import { FleetMapView } from "@/components/FleetMapView";
import { ReconciliationView } from "@/components/ReconciliationView";
import { ComplianceView } from "@/components/ComplianceView";
import { SettlementsDisputesView } from "@/components/SettlementsDisputesView";
import {
  Bus,
  FileCheck2,
  Landmark,
  ReceiptIndianRupee,
  RefreshCw,
} from "lucide-react";

type TabId = "fleet" | "reconciliation" | "compliance" | "settlements";

export default function OwnerPortalPage() {
  const [activeTab, setActiveTab] = useState<TabId>("fleet");
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    setLoading(true);
    const payload = await loadDashboardData();
    setData(payload);
    setLoading(false);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const handleResolveDispute = async (
    disputeId: string,
    decision: "APPROVE" | "REJECT",
    refundPaise: number,
  ) => {
    const res = await resolveDisputeRequest(disputeId, decision, refundPaise);
    if (res.ok && data) {
      setData({
        ...data,
        disputes: data.disputes.map((d) =>
          d.disputeId === disputeId
            ? {
                ...d,
                status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
                refundPaise,
              }
            : d,
        ),
      });
    }
  };

  const totalDigitalPaise =
    data?.shifts.reduce((acc, s) => acc + s.digitalRevenuePaise, 0) ?? 0;
  const totalCashPaise =
    data?.shifts.reduce((acc, s) => acc + s.cashRevenuePaise, 0) ?? 0;
  const anomalyCount = data?.shifts.filter((s) => s.anomalyFlag).length ?? 0;
  const openDisputesCount =
    data?.disputes.filter((d) => d.status === "OPEN").length ?? 0;

  const tabs: Array<{ id: TabId; label: string; icon: typeof Bus }> = [
    { id: "fleet", label: "Live Fleet & Corridor Map", icon: Bus },
    {
      id: "reconciliation",
      label: "Shift Reconciliation Audit",
      icon: ReceiptIndianRupee,
    },
    { id: "compliance", label: "Compliance & Permits", icon: FileCheck2 },
    { id: "settlements", label: "Settlements & Disputes", icon: Landmark },
  ];

  return (
    <div className="min-h-screen bg-[#E5E7EB] text-[#1C1C1C]">
      {/* Header */}
      <header className="border-b border-[#E5E7EB] bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0C233C] text-white shadow-sm"
              aria-label="Jammu Matador Chinar Logo"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path
                  d="M12 2.2L13.8 6.4L16.2 5.4L15.4 8.6L19.8 7.5L18.4 10.6L21.4 11.6L17.6 13.8L19.2 15.8L15.2 15.8L14.4 17.6L12.6 16.9V21.8H11.4V16.9L9.6 17.6L8.8 15.8H4.8L6.4 13.8L2.6 11.6L5.6 10.6L4.2 7.5L8.6 8.6L7.8 5.4L10.2 6.4L12 2.2Z"
                  fill="#FFFFFF"
                />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-[#1C1C1C]">
                Jammu Matador Transit — Owner &amp; Union Portal
              </h1>
              <p className="text-xs font-medium text-[#6B7280]">
                Fleet telemetry, cash vs. digital audit, compliance permits &amp;
                settlements
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                data?.mockMode
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {data?.mockMode ? "MOCK_MODE=true" : "LIVE OPS API"}
            </span>
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* KPI Strip */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-medium text-slate-500">
              Digital Fare Collection
            </div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">
              {formatRupees(totalDigitalPaise)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-medium text-slate-500">
              Conductor Logged Cash
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900">
              {formatRupees(totalCashPaise)}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-medium text-slate-500">
              Shift Audit Anomalies
            </div>
            <div className="mt-1 text-2xl font-bold text-rose-600">
              {anomalyCount}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="text-xs font-medium text-slate-500">
              Open Fare Disputes
            </div>
            <div className="mt-1 text-2xl font-bold text-amber-600">
              {openDisputesCount}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                  active
                    ? "bg-[#1C1C1C] text-white shadow-sm"
                    : "bg-white text-[#1C1C1C] hover:bg-[#FFF6CC] border border-[#E5E7EB]"
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Active View */}
        {loading || !data ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Loading Jammu Matador operations data...
          </div>
        ) : (
          <>
            {activeTab === "fleet" && (
              <FleetMapView vehicles={data.vehicles} demand={data.demand} />
            )}
            {activeTab === "reconciliation" && (
              <ReconciliationView shifts={data.shifts} />
            )}
            {activeTab === "compliance" && (
              <ComplianceView compliance={data.compliance} />
            )}
            {activeTab === "settlements" && (
              <SettlementsDisputesView
                settlements={data.settlements}
                disputes={data.disputes}
                onResolveDispute={handleResolveDispute}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

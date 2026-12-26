"use client";

import type { CorridorDemandRow, LiveVehicle } from "@/lib/types";
import { MapPin, Navigation, Radio, Users } from "lucide-react";

const OCCUPANCY_BADGE_STYLES: Record<LiveVehicle["occupancyBadge"], string> = {
  SEATS_AVAILABLE: "bg-emerald-100 text-emerald-800 border-emerald-200",
  STANDING: "bg-amber-100 text-amber-800 border-amber-200",
  PACKED: "bg-rose-100 text-rose-800 border-rose-200",
};

export function FleetMapView({
  vehicles,
  demand,
}: {
  vehicles: LiveVehicle[];
  demand: CorridorDemandRow[];
}) {
  return (
    <div className="space-y-6">
      {/* Corridor Schematic & Active Matadors */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Live Jammu Corridor Telemetry
            </h2>
            <p className="text-sm text-slate-500">
              Snapped corridor positions, tunnel dead-reckoning status, and
              hybrid occupancy badges
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
            <Radio className="h-3.5 w-3.5" />
            {vehicles.length} Active Matadors
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {vehicles.map((v) => {
            const pct = Math.min(
              100,
              Math.max(
                5,
                Math.round(
                  (v.distanceAlongCorridorMeters / v.corridorTotalMeters) * 100,
                ),
              ),
            );
            return (
              <div
                key={v.vehicleId}
                className="rounded-lg border border-slate-200 bg-slate-50 p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">
                      {v.registrationNumber}
                    </div>
                    <div className="text-xs text-slate-500">
                      {v.corridorName}
                    </div>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${OCCUPANCY_BADGE_STYLES[v.occupancyBadge]}`}
                  >
                    {v.occupancyBadge.replace("_", " ")} ({v.occupancyScore}%)
                  </span>
                </div>

                {/* Progress bar along corridor */}
                <div className="mt-4">
                  <div className="mb-1 flex justify-between text-[11px] text-slate-500">
                    <span>{v.lastPassedStopName}</span>
                    <span>Next: {v.nextStopName}</span>
                  </div>
                  <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <Navigation className="h-3.5 w-3.5 text-slate-400" />
                    {v.speedKmh} km/h · ETA {v.etaNextStopMinutes}m
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      v.status === "LIVE"
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    {v.status === "LIVE" ? "GPS LIVE" : "ESTIMATED (TUNNEL)"}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Route Demand Heat Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Users className="h-5 w-5 text-blue-600" />
          <h3 className="text-base font-semibold text-slate-900">
            Hub Demand Heat Table (Hourly Boardings & Alightings)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2.5 pr-4">Corridor</th>
                <th className="py-2.5 pr-4">Hub Stop</th>
                <th className="py-2.5 pr-4 text-right">Digital Boardings</th>
                <th className="py-2.5 pr-4 text-right">Cash Boardings</th>
                <th className="py-2.5 pr-4 text-right">Alightings</th>
                <th className="py-2.5 pr-4 text-right">Fallbacks</th>
                <th className="py-2.5 text-right">Demand Intensity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {demand.map((row) => {
                const total = row.boardingsCount + row.cashBoardingsCount;
                const intensity =
                  total >= 80 ? "HIGH" : total >= 50 ? "MODERATE" : "LOW";
                const intensityCls =
                  intensity === "HIGH"
                    ? "bg-rose-100 text-rose-800"
                    : intensity === "MODERATE"
                      ? "bg-amber-100 text-amber-800"
                      : "bg-emerald-100 text-emerald-800";
                return (
                  <tr key={`${row.corridorId}-${row.stopId}-${row.hourBucketIso}`}>
                    <td className="py-3 pr-4 font-medium text-slate-800">
                      {row.corridorName}
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-slate-400" />
                        {row.stopName}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-slate-800">
                      {row.boardingsCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-slate-800">
                      {row.cashBoardingsCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-slate-600">
                      {row.alightingsCount}
                    </td>
                    <td className="py-3 pr-4 text-right font-mono text-amber-700">
                      {row.fallbackCount}
                    </td>
                    <td className="py-3 text-right">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${intensityCls}`}
                      >
                        {intensity} ({total})
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

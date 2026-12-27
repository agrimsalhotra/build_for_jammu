import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { Corridor, HubStop } from "@jammu/contracts";
import type { LiveMatadorArrival, OccupancyBadge } from "../lib/walletAndTrips.js";
import { RIDER_THEME } from "../theme.js";

export interface CorridorMapViewProps {
  corridor: Corridor | undefined;
  stops: readonly HubStop[];
  arrivals: readonly LiveMatadorArrival[];
  originStopId: string;
  destinationStopId: string;
  onSelectOriginStop: (stopId: string) => void;
  onSelectDestinationStop: (stopId: string) => void;
  isOnline: boolean;
}

interface ProjectedPoint {
  xPct: number;
  yPct: number;
}

const MAP_HEIGHT = 240;

function projectLatLon(
  lat: number,
  lon: number,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
): ProjectedPoint {
  const latSpan = Math.max(bounds.maxLat - bounds.minLat, 0.002);
  const lonSpan = Math.max(bounds.maxLon - bounds.minLon, 0.002);
  // Pad 14% on each side so markers & labels never clip at map edges
  const xPct = 14 + ((lon - bounds.minLon) / lonSpan) * 72;
  const yPct = 14 + (1 - (lat - bounds.minLat) / latSpan) * 72;
  return {
    xPct: Math.max(8, Math.min(92, xPct)),
    yPct: Math.max(12, Math.min(88, yPct)),
  };
}

function getVehicleBadgeColor(badge: OccupancyBadge): string {
  switch (badge) {
    case "Packed":
      return RIDER_THEME.colors.danger;
    case "Standing":
      return RIDER_THEME.colors.warning;
    default:
      return RIDER_THEME.colors.success;
  }
}

export const CorridorMapView: React.FC<CorridorMapViewProps> = ({
  corridor,
  stops,
  arrivals,
  originStopId,
  destinationStopId,
  onSelectOriginStop,
  onSelectDestinationStop,
  isOnline,
}) => {
  const [tapTarget, setTapTarget] = useState<"ORIGIN" | "DEST">("ORIGIN");

  const { bounds, stopPoints, segments, vehiclePoints } = useMemo(() => {
    if (stops.length === 0) {
      return {
        bounds: { minLat: 32.7, maxLat: 32.76, minLon: 74.82, maxLon: 74.89 },
        stopPoints: [] as Array<{ stop: HubStop; point: ProjectedPoint }>,
        segments: [] as Array<{
          key: string;
          leftPct: number;
          topPct: number;
          lengthPx: number;
          angleDeg: number;
          inStretch: boolean;
        }>,
        vehiclePoints: [] as Array<{ vehicle: LiveMatadorArrival; point: ProjectedPoint }>,
      };
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;

    for (const s of stops) {
      if (s.latitude < minLat) minLat = s.latitude;
      if (s.latitude > maxLat) maxLat = s.latitude;
      if (s.longitude < minLon) minLon = s.longitude;
      if (s.longitude > maxLon) maxLon = s.longitude;
    }

    const computedBounds = { minLat, maxLat, minLon, maxLon };
    const pts = stops.map((stop) => ({
      stop,
      point: projectLatLon(stop.latitude, stop.longitude, computedBounds),
    }));

    const originOrder = stops.find((s) => s.id === originStopId)?.sequenceOrder ?? -1;
    const destOrder = stops.find((s) => s.id === destinationStopId)?.sequenceOrder ?? -1;
    const minOrder = Math.min(originOrder, destOrder);
    const maxOrder = Math.max(originOrder, destOrder);

    // Approximate 320px canvas width for segment angle/length calculation
    const approxWidth = 320;
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const x1 = (a.point.xPct / 100) * approxWidth;
      const y1 = (a.point.yPct / 100) * MAP_HEIGHT;
      const x2 = (b.point.xPct / 100) * approxWidth;
      const y2 = (b.point.yPct / 100) * MAP_HEIGHT;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lengthPx = Math.sqrt(dx * dx + dy * dy);
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const inStretch =
        originOrder >= 0 &&
        destOrder >= 0 &&
        a.stop.sequenceOrder >= minOrder &&
        b.stop.sequenceOrder <= maxOrder;

      segs.push({
        key: `${a.stop.id}-${b.stop.id}`,
        leftPct: (a.point.xPct + b.point.xPct) / 2,
        topPct: (a.point.yPct + b.point.yPct) / 2,
        lengthPx,
        angleDeg,
        inStretch,
      });
    }

    const vPts = arrivals.map((vehicle) => {
      if (typeof vehicle.lat === "number" && typeof vehicle.lon === "number") {
        return {
          vehicle,
          point: projectLatLon(vehicle.lat, vehicle.lon, computedBounds),
        };
      }
      const prev = pts.find((p) => p.stop.id === vehicle.lastPassedStopId);
      const next = pts.find((p) => p.stop.id === vehicle.nextStopId);
      if (prev && next) {
        return {
          vehicle,
          point: {
            xPct: (prev.point.xPct + next.point.xPct) / 2,
            yPct: (prev.point.yPct + next.point.yPct) / 2,
          },
        };
      }
      const fallback = prev ?? next ?? pts[0]!;
      return { vehicle, point: fallback.point };
    });

    return {
      bounds: computedBounds,
      stopPoints: pts,
      segments: segs,
      vehiclePoints: vPts,
    };
  }, [stops, arrivals, originStopId, destinationStopId]);

  return (
    <View style={styles.card} testID="corridor-map-card">
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>
            Corridor Map · {corridor?.code ?? "Jammu"}
          </Text>
          <Text style={styles.subtitle}>
            {isOnline ? "Live GPS + Hub Route" : "Offline Cached Route Map"} · {arrivals.length} Matador
            {arrivals.length === 1 ? "" : "s"}
          </Text>
        </View>
        <View style={styles.modeToggle}>
          <TouchableOpacity
            testID="map-tap-mode-origin"
            onPress={() => setTapTarget("ORIGIN")}
            style={[styles.modeBtn, tapTarget === "ORIGIN" && styles.modeBtnActive]}
          >
            <Text style={[styles.modeBtnText, tapTarget === "ORIGIN" && styles.modeBtnTextActive]}>
              Set Start
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="map-tap-mode-dest"
            onPress={() => setTapTarget("DEST")}
            style={[styles.modeBtn, tapTarget === "DEST" && styles.modeBtnActive]}
          >
            <Text style={[styles.modeBtnText, tapTarget === "DEST" && styles.modeBtnTextActive]}>
              Set End
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.mapCanvas} testID="corridor-map-canvas">
        {/* Subtle Jammu map grid lines */}
        <View style={[styles.gridLineH, { top: "25%" }]} />
        <View style={[styles.gridLineH, { top: "50%" }]} />
        <View style={[styles.gridLineH, { top: "75%" }]} />
        <View style={[styles.gridLineV, { left: "25%" }]} />
        <View style={[styles.gridLineV, { left: "50%" }]} />
        <View style={[styles.gridLineV, { left: "75%" }]} />

        {/* Route polyline segments */}
        {segments.map((seg) => (
          <View
            key={seg.key}
            style={[
              styles.routeSegment,
              seg.inStretch && styles.routeSegmentActive,
              {
                left: `${seg.leftPct}%`,
                top: `${seg.topPct}%`,
                width: seg.lengthPx,
                transform: [
                  { translateX: -seg.lengthPx / 2 },
                  { translateY: -2 },
                  { rotate: `${seg.angleDeg}deg` },
                ],
              },
            ]}
          />
        ))}

        {/* Hub stops */}
        {stopPoints.map(({ stop, point }) => {
          const isOrigin = stop.id === originStopId;
          const isDest = stop.id === destinationStopId;
          return (
            <TouchableOpacity
              key={stop.id}
              testID={`map-stop-${stop.id}`}
              onPress={() => {
                if (tapTarget === "ORIGIN") {
                  onSelectOriginStop(stop.id);
                } else {
                  onSelectDestinationStop(stop.id);
                }
              }}
              style={[
                styles.stopMarkerWrap,
                {
                  left: `${point.xPct}%`,
                  top: `${point.yPct}%`,
                },
              ]}
            >
              <View
                style={[
                  styles.stopDot,
                  isOrigin && styles.stopDotOrigin,
                  isDest && styles.stopDotDest,
                ]}
              />
              <Text style={styles.stopLabel} numberOfLines={1}>
                {stop.name}
              </Text>
            </TouchableOpacity>
          );
        })}

        {/* Live Matador markers */}
        {vehiclePoints.map(({ vehicle, point }) => {
          const bg = getVehicleBadgeColor(vehicle.occupancyBadge);
          return (
            <View
              key={vehicle.vehicleId}
              testID={`map-vehicle-${vehicle.vehicleId}`}
              style={[
                styles.vehicleMarker,
                {
                  left: `${point.xPct}%`,
                  top: `${point.yPct}%`,
                  backgroundColor: bg,
                  borderStyle: vehicle.isEstimatedDeadReckoning ? "dashed" : "solid",
                },
              ]}
            >
              <Text style={styles.vehicleMarkerText}>
                {vehicle.registrationNumber.slice(-4)}
              </Text>
            </View>
          );
        })}

        <Text style={styles.boundsCaption}>
          {bounds.minLat.toFixed(3)}°N–{bounds.maxLat.toFixed(3)}°N · {bounds.minLon.toFixed(3)}°E
        </Text>
      </View>

      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: RIDER_THEME.colors.primary }]} />
          <Text style={styles.legendText}>Start</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: "#7C3AED" }]} />
          <Text style={styles.legendText}>End</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: RIDER_THEME.colors.success }]} />
          <Text style={styles.legendText}>Seats</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: RIDER_THEME.colors.warning }]} />
          <Text style={styles.legendText}>Standing</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: RIDER_THEME.colors.danger }]} />
          <Text style={styles.legendText}>Packed</Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: RIDER_THEME.colors.surface,
    borderRadius: RIDER_THEME.radius.lg,
    padding: RIDER_THEME.spacing.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 16,
    fontWeight: "800",
    color: RIDER_THEME.colors.text,
  },
  subtitle: {
    fontSize: 12,
    color: RIDER_THEME.colors.textMuted,
    marginTop: 2,
  },
  modeToggle: {
    flexDirection: "row",
    gap: 4,
  },
  modeBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RIDER_THEME.radius.sm,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    backgroundColor: RIDER_THEME.colors.bg,
  },
  modeBtnActive: {
    backgroundColor: RIDER_THEME.colors.primary,
    borderColor: RIDER_THEME.colors.primary,
  },
  modeBtnText: {
    fontSize: 11,
    fontWeight: "700",
    color: RIDER_THEME.colors.text,
  },
  modeBtnTextActive: {
    color: "#FFFFFF",
  },
  mapCanvas: {
    height: MAP_HEIGHT,
    backgroundColor: "#E8F1F5",
    borderRadius: RIDER_THEME.radius.md,
    borderWidth: 1,
    borderColor: "#CBDCE6",
    overflow: "hidden",
    position: "relative",
  },
  gridLineH: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: "rgba(15, 76, 129, 0.08)",
  },
  gridLineV: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: "rgba(15, 76, 129, 0.08)",
  },
  routeSegment: {
    position: "absolute",
    height: 4,
    backgroundColor: "#94A3B8",
    borderRadius: 2,
  },
  routeSegmentActive: {
    backgroundColor: RIDER_THEME.colors.primary,
    height: 5,
  },
  stopMarkerWrap: {
    position: "absolute",
    transform: [{ translateX: -8 }, { translateY: -8 }],
    alignItems: "center",
    maxWidth: 96,
  },
  stopDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: "#FFFFFF",
    borderWidth: 3,
    borderColor: RIDER_THEME.colors.primary,
  },
  stopDotOrigin: {
    borderColor: RIDER_THEME.colors.primary,
    backgroundColor: RIDER_THEME.colors.primary,
  },
  stopDotDest: {
    borderColor: "#7C3AED",
    backgroundColor: "#7C3AED",
  },
  stopLabel: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "700",
    color: RIDER_THEME.colors.text,
    backgroundColor: "rgba(255,255,255,0.88)",
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  vehicleMarker: {
    position: "absolute",
    transform: [{ translateX: -18 }, { translateY: -12 }],
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  vehicleMarkerText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
  },
  boundsCaption: {
    position: "absolute",
    right: 6,
    bottom: 4,
    fontSize: 9,
    color: RIDER_THEME.colors.textMuted,
    backgroundColor: "rgba(255,255,255,0.75)",
    paddingHorizontal: 4,
    borderRadius: 3,
  },
  legendRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    alignItems: "center",
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 11,
    color: RIDER_THEME.colors.textMuted,
    fontWeight: "600",
  },
});

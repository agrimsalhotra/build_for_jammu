import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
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

const MAP_HEIGHT = 260;

function projectLatLon(
  lat: number,
  lon: number,
  bounds: { minLat: number; maxLat: number; minLon: number; maxLon: number },
): ProjectedPoint {
  const latSpan = Math.max(bounds.maxLat - bounds.minLat, 0.002);
  const lonSpan = Math.max(bounds.maxLon - bounds.minLon, 0.002);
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

function resolveVehicleLatLon(
  v: LiveMatadorArrival,
  stops: readonly HubStop[],
): { latitude: number; longitude: number } {
  const prevStop = stops.find((s) => s.id === v.lastPassedStopId);
  const nextStop = stops.find((s) => s.id === v.nextStopId);
  const latitude =
    typeof v.lat === "number"
      ? v.lat
      : prevStop && nextStop
        ? (prevStop.latitude + nextStop.latitude) / 2
        : (prevStop ?? nextStop ?? stops[0])?.latitude ?? 32.7266;
  const longitude =
    typeof v.lon === "number"
      ? v.lon
      : prevStop && nextStop
        ? (prevStop.longitude + nextStop.longitude) / 2
        : (prevStop ?? nextStop ?? stops[0])?.longitude ?? 74.857;
  return { latitude, longitude };
}

export function buildLeafletMapHtml(params: {
  stops: readonly HubStop[];
  arrivals: readonly LiveMatadorArrival[];
  originStopId: string;
  destinationStopId: string;
}): string {
  const { stops, arrivals, originStopId, destinationStopId } = params;

  const stopPayload = stops.map((s) => ({
    id: s.id,
    name: s.name,
    lat: s.latitude,
    lon: s.longitude,
    order: s.sequenceOrder,
    isOrigin: s.id === originStopId,
    isDest: s.id === destinationStopId,
  }));

  const originOrder = stops.find((s) => s.id === originStopId)?.sequenceOrder ?? -1;
  const destOrder = stops.find((s) => s.id === destinationStopId)?.sequenceOrder ?? -1;
  const minOrder = Math.min(originOrder, destOrder);
  const maxOrder = Math.max(originOrder, destOrder);

  const stretchCoords =
    originOrder >= 0 && destOrder >= 0
      ? stops
          .filter((s) => s.sequenceOrder >= minOrder && s.sequenceOrder <= maxOrder)
          .map((s) => [s.latitude, s.longitude])
      : [];

  const vehiclePayload = arrivals.map((v) => {
    const pos = resolveVehicleLatLon(v, stops);
    return {
      vehicleId: v.vehicleId,
      reg: v.registrationNumber,
      shortReg: v.registrationNumber.slice(-4),
      lat: pos.latitude,
      lon: pos.longitude,
      badge: v.occupancyBadge,
      color: getVehicleBadgeColor(v.occupancyBadge),
      eta: v.etaMinutes,
      estimated: Boolean(v.isEstimatedDeadReckoning),
    };
  });

  const dataJson = JSON.stringify({
    stops: stopPayload,
    stretchCoords,
    vehicles: vehiclePayload,
  });

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #e8f1f5; }
    .matador-pin {
      color: #fff;
      font-family: -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 11px;
      font-weight: 800;
      padding: 3px 7px;
      border-radius: 12px;
      border: 2px solid #fff;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      white-space: nowrap;
    }
    .stop-label {
      font-size: 10px;
      font-weight: 700;
      color: #0f172a;
      background: rgba(255,255,255,0.92);
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 1px 4px;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    const DATA = ${dataJson};
    const map = L.map("map", { zoomControl: true, attributionControl: false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19
    }).addTo(map);

    const routeCoords = DATA.stops.map(s => [s.lat, s.lon]);
    if (routeCoords.length > 1) {
      L.polyline(routeCoords, { color: "#64748b", weight: 4, opacity: 0.75 }).addTo(map);
      map.fitBounds(routeCoords, { padding: [28, 28] });
    } else {
      map.setView([32.7266, 74.8570], 13);
    }

    if (DATA.stretchCoords.length > 1) {
      L.polyline(DATA.stretchCoords, { color: "#1d4ed8", weight: 6, opacity: 0.95 }).addTo(map);
    }

    DATA.stops.forEach(s => {
      const fill = s.isOrigin ? "#1d4ed8" : s.isDest ? "#7c3aed" : "#ffffff";
      const stroke = s.isOrigin ? "#1d4ed8" : s.isDest ? "#7c3aed" : "#0f172a";
      const marker = L.circleMarker([s.lat, s.lon], {
        radius: s.isOrigin || s.isDest ? 8 : 6,
        color: stroke,
        weight: 3,
        fillColor: fill,
        fillOpacity: 1
      }).addTo(map);
      marker.bindTooltip(s.name, { permanent: true, direction: "top", offset: [0, -8], className: "stop-label" });
      marker.on("click", () => {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: "SELECT_STOP", stopId: s.id }));
        }
      });
    });

    DATA.vehicles.forEach(v => {
      const icon = L.divIcon({
        className: "",
        html: '<div class="matador-pin" style="background:' + v.color + ';' + (v.estimated ? 'border-style:dashed;' : '') + '">' + v.shortReg + '</div>',
        iconSize: [44, 22],
        iconAnchor: [22, 11]
      });
      L.marker([v.lat, v.lon], { icon }).addTo(map)
        .bindPopup("<b>" + v.reg + "</b><br/>" + v.badge + " · " + v.eta + " min");
    });
  </script>
</body>
</html>`;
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
  const [mapEngine, setMapEngine] = useState<"GOOGLE" | "OSM">("GOOGLE");

  const routeCoordinates = useMemo(
    () => stops.map((s) => ({ latitude: s.latitude, longitude: s.longitude })),
    [stops],
  );

  const stretchCoordinates = useMemo(() => {
    const originOrder = stops.find((s) => s.id === originStopId)?.sequenceOrder ?? -1;
    const destOrder = stops.find((s) => s.id === destinationStopId)?.sequenceOrder ?? -1;
    if (originOrder < 0 || destOrder < 0) return [];
    const minOrder = Math.min(originOrder, destOrder);
    const maxOrder = Math.max(originOrder, destOrder);
    return stops
      .filter((s) => s.sequenceOrder >= minOrder && s.sequenceOrder <= maxOrder)
      .map((s) => ({ latitude: s.latitude, longitude: s.longitude }));
  }, [stops, originStopId, destinationStopId]);

  const mapRegion = useMemo(() => {
    if (stops.length === 0) {
      return {
        latitude: 32.7266,
        longitude: 74.857,
        latitudeDelta: 0.04,
        longitudeDelta: 0.04,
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
    return {
      latitude: (minLat + maxLat) / 2,
      longitude: (minLon + maxLon) / 2,
      latitudeDelta: Math.max((maxLat - minLat) * 1.45, 0.015),
      longitudeDelta: Math.max((maxLon - minLon) * 1.45, 0.015),
    };
  }, [stops]);

  const leafletHtml = useMemo(
    () =>
      buildLeafletMapHtml({
        stops,
        arrivals,
        originStopId,
        destinationStopId,
      }),
    [stops, arrivals, originStopId, destinationStopId],
  );

  const handleStopTap = (stopId: string) => {
    if (tapTarget === "ORIGIN") {
      onSelectOriginStop(stopId);
    } else {
      onSelectDestinationStop(stopId);
    }
  };

  const handleWebViewMessage = (event: WebViewMessageEvent) => {
    try {
      const parsed = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        stopId?: string;
      };
      if (parsed.type === "SELECT_STOP" && parsed.stopId) {
        handleStopTap(parsed.stopId);
      }
    } catch {
      // ignore malformed WebView bridge message
    }
  };

  // Offline schematic fallback for tunnel / dead-zone mode when map tiles are unreachable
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
      const pos = resolveVehicleLatLon(vehicle, stops);
      return {
        vehicle,
        point: projectLatLon(pos.latitude, pos.longitude, computedBounds),
      };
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
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>
            Corridor Map · {corridor?.code ?? "Jammu"}
          </Text>
          <Text style={styles.subtitle}>
            {!isOnline
              ? "Offline Route Map (Cached)"
              : mapEngine === "GOOGLE"
                ? "Google Maps · Live Path & Matadors"
                : "OpenStreetMap · Live Path & Matadors"}{" "}
            · {arrivals.length} Matador{arrivals.length === 1 ? "" : "s"}
          </Text>
        </View>
        <View style={styles.modeToggle}>
          {isOnline ? (
            <TouchableOpacity
              testID="map-engine-toggle"
              onPress={() => setMapEngine((e) => (e === "GOOGLE" ? "OSM" : "GOOGLE"))}
              style={styles.modeBtn}
            >
              <Text style={styles.modeBtnText}>
                {mapEngine === "GOOGLE" ? "OSM" : "Google"}
              </Text>
            </TouchableOpacity>
          ) : null}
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

      {isOnline && mapEngine === "GOOGLE" ? (
        <View style={styles.webViewWrap} testID="corridor-google-map-wrap">
          <MapView
            testID="corridor-google-map"
            provider={PROVIDER_GOOGLE}
            region={mapRegion}
            style={styles.webView}
          >
            {routeCoordinates.length > 1 ? (
              <Polyline
                coordinates={routeCoordinates}
                strokeColor="#64748B"
                strokeWidth={4}
              />
            ) : null}
            {stretchCoordinates.length > 1 ? (
              <Polyline
                coordinates={stretchCoordinates}
                strokeColor={RIDER_THEME.colors.primary}
                strokeWidth={6}
              />
            ) : null}

            {stops.map((stop) => {
              const isOrigin = stop.id === originStopId;
              const isDest = stop.id === destinationStopId;
              return (
                <Marker
                  key={stop.id}
                  testID={`google-stop-${stop.id}`}
                  coordinate={{ latitude: stop.latitude, longitude: stop.longitude }}
                  title={stop.name}
                  description={isOrigin ? "Boarding Hub" : isDest ? "Destination Hub" : stop.code}
                  pinColor={
                    isOrigin
                      ? RIDER_THEME.colors.primary
                      : isDest
                        ? "#7C3AED"
                        : "#0F172A"
                  }
                  onPress={() => handleStopTap(stop.id)}
                />
              );
            })}

            {arrivals.map((vehicle) => {
              const pos = resolveVehicleLatLon(vehicle, stops);
              const bg = getVehicleBadgeColor(vehicle.occupancyBadge);
              return (
                <Marker
                  key={vehicle.vehicleId}
                  testID={`google-vehicle-${vehicle.vehicleId}`}
                  coordinate={pos}
                  title={vehicle.registrationNumber}
                  description={`${vehicle.occupancyBadge} · ${vehicle.etaMinutes} min${
                    vehicle.isEstimatedDeadReckoning ? " (Est.)" : ""
                  }`}
                >
                  <View
                    style={[
                      styles.googleMatadorPin,
                      {
                        backgroundColor: bg,
                        borderStyle: vehicle.isEstimatedDeadReckoning ? "dashed" : "solid",
                      },
                    ]}
                  >
                    <Text style={styles.vehicleMarkerText}>
                      {vehicle.registrationNumber.slice(-4)}
                    </Text>
                  </View>
                </Marker>
              );
            })}
          </MapView>
        </View>
      ) : isOnline ? (
        <View style={styles.webViewWrap} testID="corridor-osm-webview-wrap">
          <WebView
            testID="corridor-osm-webview"
            source={{ html: leafletHtml }}
            onMessage={handleWebViewMessage}
            style={styles.webView}
          />
        </View>
      ) : (
        <View style={styles.mapCanvas} testID="corridor-map-canvas">
          <View style={[styles.gridLineH, { top: "25%" }]} />
          <View style={[styles.gridLineH, { top: "50%" }]} />
          <View style={[styles.gridLineH, { top: "75%" }]} />
          <View style={[styles.gridLineV, { left: "25%" }]} />
          <View style={[styles.gridLineV, { left: "50%" }]} />
          <View style={[styles.gridLineV, { left: "75%" }]} />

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

          {stopPoints.map(({ stop, point }) => {
            const isOrigin = stop.id === originStopId;
            const isDest = stop.id === destinationStopId;
            return (
              <TouchableOpacity
                key={stop.id}
                testID={`map-stop-${stop.id}`}
                onPress={() => handleStopTap(stop.id)}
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
      )}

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
  webViewWrap: {
    height: MAP_HEIGHT,
    borderRadius: RIDER_THEME.radius.md,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  webView: {
    flex: 1,
    height: MAP_HEIGHT,
  },
  googleMatadorPin: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: "#FFFFFF",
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

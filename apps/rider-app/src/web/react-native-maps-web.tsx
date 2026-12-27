import React, { useEffect, useMemo } from "react";

export const PROVIDER_GOOGLE = "google";

interface LatLng {
  latitude: number;
  longitude: number;
}

interface PolylineProps {
  coordinates: LatLng[];
  strokeColor?: string;
  strokeWidth?: number;
}

interface MarkerProps {
  coordinate: LatLng;
  title?: string;
  description?: string;
  pinColor?: string;
  onPress?: () => void;
  testID?: string;
  children?: React.ReactNode;
}

export const Polyline: React.FC<PolylineProps> = () => null;
export const Marker: React.FC<MarkerProps> = () => null;

export const MapView: React.FC<{
  provider?: string;
  initialRegion?: LatLng & { latitudeDelta: number; longitudeDelta: number };
  region?: LatLng & { latitudeDelta: number; longitudeDelta: number };
  testID?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ initialRegion, region, testID, style, children }) => {
  const { polylines, markers } = useMemo(() => {
    const polys: Array<{ coords: Array<[number, number]>; color: string; weight: number }> = [];
    const marks: Array<{
      id: string;
      lat: number;
      lon: number;
      title: string;
      description: string;
      color: string;
      isVehicle: boolean;
      onPress?: () => void;
    }> = [];

    const visit = (node: React.ReactNode) => {
      React.Children.forEach(node, (child) => {
        if (!React.isValidElement(child)) return;
        if (child.type === Polyline) {
          const p = child.props as PolylineProps;
          if (Array.isArray(p.coordinates) && p.coordinates.length > 0) {
            polys.push({
              coords: p.coordinates.map((c) => [c.latitude, c.longitude]),
              color: p.strokeColor ?? "#1D4ED8",
              weight: p.strokeWidth ?? 4,
            });
          }
        } else if (child.type === Marker) {
          const m = child.props as MarkerProps;
          if (m.coordinate) {
            marks.push({
              id: String(child.key ?? marks.length),
              lat: m.coordinate.latitude,
              lon: m.coordinate.longitude,
              title: m.title ?? "",
              description: m.description ?? "",
              color: m.pinColor ?? "#0F172A",
              isVehicle: Boolean(m.children),
              onPress: m.onPress,
            });
          }
        } else if (child.props && typeof child.props === "object" && "children" in child.props) {
          visit((child.props as { children?: React.ReactNode }).children);
        }
      });
    };

    visit(children);
    return { polylines: polys, markers: marks };
  }, [children]);

  useEffect(() => {
    const handler = (ev: MessageEvent) => {
      if (typeof ev.data !== "string") return;
      try {
        const msg = JSON.parse(ev.data) as { type?: string; markerId?: string };
        if (msg.type === "MAP_MARKER_PRESS" && msg.markerId) {
          const target = markers.find((m) => m.id === msg.markerId);
          target?.onPress?.();
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [markers]);

  const center = region ?? initialRegion ?? { latitude: 32.7266, longitude: 74.857 };
  const payloadJson = JSON.stringify({
    center: [center.latitude, center.longitude],
    polylines,
    markers: markers.map(({ onPress: _unused, ...rest }) => rest),
  });

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #e8f1f5; }
    .matador-pin {
      background: #16a34a;
      color: #fff;
      font: 800 11px/1 system-ui, sans-serif;
      padding: 4px 7px;
      border-radius: 12px;
      border: 2px solid #fff;
      box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      white-space: nowrap;
    }
    .stop-tip {
      font: 700 10px/1.2 system-ui, sans-serif;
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
    const DATA = ${payloadJson};
    const map = L.map("map", { zoomControl: true, attributionControl: false });
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      maxZoom: 19
    }).addTo(map);

    const allCoords = [];
    DATA.polylines.forEach(p => {
      L.polyline(p.coords, { color: p.color, weight: p.weight, opacity: 0.9 }).addTo(map);
      p.coords.forEach(c => allCoords.push(c));
    });

    if (allCoords.length > 1) {
      map.fitBounds(allCoords, { padding: [28, 28] });
    } else {
      map.setView(DATA.center, 13);
    }

    DATA.markers.forEach(m => {
      if (m.isVehicle) {
        const icon = L.divIcon({
          className: "",
          html: '<div class="matador-pin">' + m.title.slice(-4) + '</div>',
          iconSize: [44, 22],
          iconAnchor: [22, 11]
        });
        L.marker([m.lat, m.lon], { icon }).addTo(map)
          .bindPopup("<b>" + m.title + "</b><br/>" + m.description);
      } else {
        const cm = L.circleMarker([m.lat, m.lon], {
          radius: 7,
          color: m.color,
          weight: 3,
          fillColor: "#ffffff",
          fillOpacity: 1
        }).addTo(map);
        if (m.title) {
          cm.bindTooltip(m.title, { permanent: true, direction: "top", offset: [0, -8], className: "stop-tip" });
        }
        cm.on("click", () => {
          window.parent.postMessage(JSON.stringify({ type: "MAP_MARKER_PRESS", markerId: m.id }), "*");
        });
      }
    });
  </script>
</body>
</html>`;

  return (
    <iframe
      data-testid={testID ?? "web-map-view"}
      title="Jammu Matador Corridor Map"
      srcDoc={html}
      style={{
        width: "100%",
        height: "100%",
        border: "none",
        display: "block",
        ...(style ?? {}),
      }}
    />
  );
};

export default MapView;

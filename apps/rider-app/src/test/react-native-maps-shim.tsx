import React from "react";

export const PROVIDER_GOOGLE = "google";

export const MapView: React.FC<{
  provider?: string;
  initialRegion?: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  };
  region?: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  };
  testID?: string;
  style?: unknown;
  children?: React.ReactNode;
}> = ({ provider, initialRegion, region, testID, children }) => (
  <div
    data-testid={testID ?? "mock-google-map"}
    data-provider={provider ?? ""}
    data-lat={String((region ?? initialRegion)?.latitude ?? "")}
    data-lon={String((region ?? initialRegion)?.longitude ?? "")}
  >
    {children}
  </div>
);

export const Polyline: React.FC<{
  coordinates: Array<{ latitude: number; longitude: number }>;
  strokeColor?: string;
  strokeWidth?: number;
}> = ({ coordinates, strokeColor }) => (
  <div
    data-testid="google-map-polyline"
    data-points={String(coordinates.length)}
    data-color={strokeColor ?? ""}
  />
);

export const Marker: React.FC<{
  coordinate: { latitude: number; longitude: number };
  title?: string;
  description?: string;
  pinColor?: string;
  onPress?: () => void;
  testID?: string;
  children?: React.ReactNode;
}> = ({ coordinate, title, pinColor, onPress, testID, children }) => (
  <button
    type="button"
    data-testid={testID ?? "google-map-marker"}
    data-lat={String(coordinate.latitude)}
    data-lon={String(coordinate.longitude)}
    data-title={title ?? ""}
    data-color={pinColor ?? ""}
    onClick={onPress}
  >
    {children}
  </button>
);

export default MapView;

import React from "react";

export interface WebViewMessageEvent {
  nativeEvent: {
    data: string;
  };
}

export const WebView: React.FC<{
  source?: { html?: string; uri?: string };
  onMessage?: (event: WebViewMessageEvent) => void;
  testID?: string;
  style?: unknown;
}> = ({ source, testID }) => (
  <div
    data-testid={testID ?? "mock-webview"}
    data-html-length={source?.html ? String(source.html.length) : "0"}
    data-has-leaflet={source?.html?.includes("leaflet") ? "true" : "false"}
    data-has-osm={source?.html?.includes("tile.openstreetmap.org") ? "true" : "false"}
  />
);

export default WebView;

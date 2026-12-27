import React, { useEffect } from "react";

export interface WebViewMessageEvent {
  nativeEvent: {
    data: string;
  };
}

export const WebView: React.FC<{
  source?: { html?: string; uri?: string };
  onMessage?: (event: WebViewMessageEvent) => void;
  testID?: string;
  style?: React.CSSProperties;
}> = ({ source, onMessage, testID, style }) => {
  useEffect(() => {
    if (!onMessage) return;
    const handler = (ev: MessageEvent) => {
      if (typeof ev.data === "string") {
        onMessage({ nativeEvent: { data: ev.data } });
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [onMessage]);

  const patchedHtml = source?.html?.replace(
    "window.ReactNativeWebView.postMessage(",
    "window.parent.postMessage(",
  );

  return (
    <iframe
      data-testid={testID}
      title="Jammu Corridor Map"
      srcDoc={patchedHtml}
      src={!patchedHtml ? source?.uri : undefined}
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

export default WebView;

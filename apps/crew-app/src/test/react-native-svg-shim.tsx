import React from "react";

export function Svg({
  children,
  testID,
  width,
  height,
  viewBox,
}: {
  children?: React.ReactNode;
  testID?: string;
  width?: number;
  height?: number;
  viewBox?: string;
}) {
  return (
    <svg data-testid={testID} width={width} height={height} viewBox={viewBox}>
      {children}
    </svg>
  );
}

export function Circle(props: Record<string, unknown>) {
  return <circle {...props} />;
}

export function Rect(props: Record<string, unknown>) {
  return <rect {...props} />;
}

export function Path(props: Record<string, unknown>) {
  return <path {...props} />;
}

export default Svg;

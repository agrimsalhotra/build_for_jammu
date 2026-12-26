import React from "react";

interface BaseProps {
  children?: React.ReactNode;
  testID?: string;
  accessibilityLabel?: string;
  style?: unknown;
  [key: string]: unknown;
}

export function View({ children, testID, accessibilityLabel }: BaseProps) {
  return (
    <div data-testid={testID} aria-label={accessibilityLabel}>
      {children}
    </div>
  );
}

export function SafeAreaView({ children, testID }: BaseProps) {
  return <div data-testid={testID}>{children}</div>;
}

export function ScrollView({ children, testID }: BaseProps) {
  return <div data-testid={testID}>{children}</div>;
}

export function Text({ children, testID }: BaseProps) {
  return <span data-testid={testID}>{children}</span>;
}

export function Pressable({
  children,
  testID,
  accessibilityLabel,
  disabled,
  onPress,
}: BaseProps & {
  disabled?: boolean;
  onPress?: () => void;
  style?: unknown;
}) {
  return (
    <button
      type="button"
      data-testid={testID}
      aria-label={accessibilityLabel}
      disabled={Boolean(disabled)}
      onClick={() => onPress?.()}
    >
      {children}
    </button>
  );
}

export const StyleSheet = {
  create<T extends Record<string, unknown>>(styles: T): T {
    return styles;
  },
};

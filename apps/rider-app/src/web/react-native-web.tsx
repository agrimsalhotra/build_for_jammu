import React from "react";

type RnStyle = Record<string, unknown> | null | undefined | false | RnStyle[];

function flattenStyle(style: RnStyle, isView = false): React.CSSProperties {
  const merged: Record<string, unknown> = {};
  const apply = (item: RnStyle) => {
    if (!item) return;
    if (Array.isArray(item)) {
      for (const sub of item) apply(sub);
      return;
    }
    if (typeof item === "object") {
      Object.assign(merged, item);
    }
  };
  apply(style);

  if ("paddingHorizontal" in merged) {
    merged.paddingLeft ??= merged.paddingHorizontal;
    merged.paddingRight ??= merged.paddingHorizontal;
    delete merged.paddingHorizontal;
  }
  if ("paddingVertical" in merged) {
    merged.paddingTop ??= merged.paddingVertical;
    merged.paddingBottom ??= merged.paddingVertical;
    delete merged.paddingVertical;
  }
  if ("marginHorizontal" in merged) {
    merged.marginLeft ??= merged.marginHorizontal;
    merged.marginRight ??= merged.marginHorizontal;
    delete merged.marginHorizontal;
  }
  if ("marginVertical" in merged) {
    merged.marginTop ??= merged.marginVertical;
    merged.marginBottom ??= merged.marginVertical;
    delete merged.marginVertical;
  }

  if (isView) {
    return {
      display: "flex",
      flexDirection: "column",
      boxSizing: "border-box",
      ...(merged.flex !== undefined && merged.minHeight === undefined ? { minHeight: 0 } : {}),
      ...(merged as React.CSSProperties),
    };
  }
  return merged as React.CSSProperties;
}

export const StyleSheet = {
  create: <T extends Record<string, unknown>>(styles: T): T => styles,
  absoluteFillObject: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
};

export const View: React.FC<{
  children?: React.ReactNode;
  style?: RnStyle;
  testID?: string;
}> = ({ children, style, testID }) => (
  <div data-testid={testID} style={flattenStyle(style, true)}>
    {children}
  </div>
);

export const SafeAreaView = View;

export const ScrollView: React.FC<{
  children?: React.ReactNode;
  style?: RnStyle;
  contentContainerStyle?: RnStyle;
  testID?: string;
}> = ({ children, style, contentContainerStyle, testID }) => (
  <div
    data-testid={testID}
    style={{
      overflowY: "auto",
      minHeight: 0,
      WebkitOverflowScrolling: "touch",
      ...flattenStyle(style, true),
    }}
  >
    <div style={flattenStyle(contentContainerStyle, true)}>{children}</div>
  </div>
);

export const Text: React.FC<{
  children?: React.ReactNode;
  style?: RnStyle;
  testID?: string;
}> = ({ children, style, testID }) => (
  <span data-testid={testID} style={flattenStyle(style, false)}>
    {children}
  </span>
);

export const TextInput: React.FC<{
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  keyboardType?: string;
  maxLength?: number;
  style?: RnStyle;
  testID?: string;
}> = ({ value, onChangeText, placeholder, maxLength, style, testID }) => (
  <input
    data-testid={testID}
    value={value ?? ""}
    placeholder={placeholder}
    maxLength={maxLength}
    onChange={(e) => onChangeText?.(e.target.value)}
    style={{
      fontFamily: "inherit",
      outline: "none",
      boxSizing: "border-box",
      ...flattenStyle(style, false),
    }}
  />
);

export const TouchableOpacity: React.FC<{
  children?: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  style?: RnStyle;
  testID?: string;
  accessibilityRole?: string;
}> = ({ children, onPress, disabled, style, testID }) => (
  <button
    type="button"
    onClick={onPress}
    disabled={disabled}
    data-testid={testID}
    style={{
      border: "none",
      cursor: disabled ? "not-allowed" : "pointer",
      opacity: disabled ? 0.55 : 1,
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: "inherit",
      ...flattenStyle(style, false),
    }}
  >
    {children}
  </button>
);

export const Pressable = TouchableOpacity;

export const Modal: React.FC<{
  visible?: boolean;
  transparent?: boolean;
  animationType?: string;
  onRequestClose?: () => void;
  children?: React.ReactNode;
}> = ({ visible = true, children }) =>
  visible ? (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {children}
    </div>
  ) : null;

export const Platform = {
  OS: "web" as const,
  select: <T,>(obj: { web?: T; default?: T }) => obj.web ?? obj.default,
};

export const NativeModules: Record<string, unknown> = {};

export class NativeEventEmitter {
  addListener() {
    return { remove() {} };
  }
  removeAllListeners() {}
}

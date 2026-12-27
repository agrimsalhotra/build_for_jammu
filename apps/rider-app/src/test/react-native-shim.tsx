import React from "react";

export const StyleSheet = {
  create: <T extends Record<string, unknown>>(styles: T): T => styles,
  absoluteFillObject: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
};

export const Platform = {
  OS: "web" as const,
};

export const View: React.FC<Record<string, unknown>> = ({ children, testID, ...rest }) => (
  <div data-testid={testID as string | undefined} {...rest}>
    {children as React.ReactNode}
  </div>
);

export const SafeAreaView = View;
export const ScrollView = View;

export const Text: React.FC<Record<string, unknown>> = ({ children, testID, ...rest }) => (
  <span data-testid={testID as string | undefined} {...rest}>
    {children as React.ReactNode}
  </span>
);

export const TextInput: React.FC<{
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  keyboardType?: string;
  maxLength?: number;
  testID?: string;
  style?: unknown;
}> = ({ value, onChangeText, placeholder, maxLength, testID }) => (
  <input
    data-testid={testID}
    value={value ?? ""}
    placeholder={placeholder}
    maxLength={maxLength}
    onChange={(e) => onChangeText?.(e.target.value)}
  />
);

export const TouchableOpacity: React.FC<{
  children?: React.ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  testID?: string;
  accessibilityRole?: string;
}> = ({ children, onPress, disabled, testID }) => (
  <button type="button" onClick={onPress} disabled={disabled} data-testid={testID}>
    {children}
  </button>
);

export const Modal: React.FC<{
  visible?: boolean;
  transparent?: boolean;
  animationType?: string;
  onRequestClose?: () => void;
  children?: React.ReactNode;
}> = ({ visible = true, children }) => (visible ? <div>{children}</div> : null);

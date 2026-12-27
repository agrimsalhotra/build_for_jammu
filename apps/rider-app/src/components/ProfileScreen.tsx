import React, { useState } from "react";
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { RIDER_THEME } from "../theme.js";

export interface RiderProfile {
  riderId: string;
  name: string;
  phone: string;
  verifiedAt: string;
}

export interface ProfileScreenProps {
  profile: RiderProfile | null;
  onLoginSuccess: (profile: RiderProfile) => void;
  onLogout: () => void;
}

const DEMO_OTP = "123456";

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  profile,
  onLoginSuccess,
  onLogout,
}) => {
  const [name, setName] = useState(profile?.name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [otpStep, setOtpStep] = useState<"PHONE" | "OTP">("PHONE");
  const [otpCode, setOtpCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const normalizedPhone = phone.replace(/\D/g, "").slice(-10);

  const handleSendOtp = () => {
    if (normalizedPhone.length !== 10) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }
    setError(null);
    setOtpCode("");
    setOtpStep("OTP");
  };

  const handleVerifyOtp = () => {
    if (otpCode.trim() !== DEMO_OTP) {
      setError(`Invalid OTP. Enter ${DEMO_OTP} to verify.`);
      return;
    }
    setError(null);
    onLoginSuccess({
      riderId: `rider-${normalizedPhone}`,
      name: name.trim() || "Jammu Rider",
      phone: `+91 ${normalizedPhone}`,
      verifiedAt: new Date().toISOString(),
    });
    setOtpStep("PHONE");
    setOtpCode("");
  };

  if (profile) {
    const initials = profile.name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("");

    return (
      <View style={styles.card} testID="profile-logged-in-card">
        <View style={styles.profileHeader}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials || "JR"}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} testID="profile-name">
              {profile.name}
            </Text>
            <Text style={styles.subtitle} testID="profile-phone">
              {profile.phone}
            </Text>
          </View>
          <View style={styles.verifiedBadge}>
            <Text style={styles.verifiedText}>OTP Verified</Text>
          </View>
        </View>

        <View style={styles.infoBox}>
          <Text style={styles.infoLabel}>Rider ID</Text>
          <Text style={styles.infoValue} testID="profile-rider-id">
            {profile.riderId}
          </Text>
        </View>

        <TouchableOpacity
          testID="profile-logout-btn"
          onPress={onLogout}
          style={styles.logoutBtn}
        >
          <Text style={styles.logoutBtnText}>Sign Out</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.card} testID="profile-login-card">
      <Text style={styles.title}>Rider Profile & OTP Login</Text>
      <Text style={styles.subtitle}>
        Verify your mobile number via OTP to link your Jammu Matador wallet and trip receipts.
      </Text>

      {otpStep === "PHONE" ? (
        <View style={styles.form}>
          <Text style={styles.fieldLabel}>Full Name (optional)</Text>
          <TextInput
            testID="profile-name-input"
            value={name}
            onChangeText={setName}
            placeholder="e.g. Aarav Sharma"
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>Mobile Number (+91)</Text>
          <TextInput
            testID="profile-phone-input"
            value={phone}
            onChangeText={setPhone}
            placeholder="9876543210"
            keyboardType="phone-pad"
            maxLength={13}
            style={styles.input}
          />

          {error ? (
            <Text style={styles.errorText} testID="profile-auth-error">
              {error}
            </Text>
          ) : null}

          <TouchableOpacity
            testID="send-otp-btn"
            onPress={handleSendOtp}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>Send OTP</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.form} testID="otp-prompt-box">
          <Text style={styles.otpPromptTitle}>
            Enter 6-digit OTP sent to +91 {normalizedPhone}
          </Text>
          <Text style={styles.otpHint}>Demo OTP: {DEMO_OTP}</Text>

          <TextInput
            testID="profile-otp-input"
            value={otpCode}
            onChangeText={setOtpCode}
            placeholder="Enter 6-digit OTP"
            keyboardType="number-pad"
            maxLength={6}
            style={styles.input}
          />

          {error ? (
            <Text style={styles.errorText} testID="profile-auth-error">
              {error}
            </Text>
          ) : null}

          <TouchableOpacity
            testID="verify-otp-btn"
            onPress={handleVerifyOtp}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>Verify OTP & Login</Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="otp-change-phone-btn"
            onPress={() => {
              setOtpStep("PHONE");
              setError(null);
            }}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>Change Mobile Number</Text>
          </TouchableOpacity>
        </View>
      )}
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
    gap: 12,
  },
  profileHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: RIDER_THEME.colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },
  title: {
    fontSize: 17,
    fontWeight: "800",
    color: RIDER_THEME.colors.text,
  },
  subtitle: {
    fontSize: 12,
    color: RIDER_THEME.colors.textMuted,
    marginTop: 2,
  },
  verifiedBadge: {
    backgroundColor: RIDER_THEME.colors.successSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RIDER_THEME.radius.sm,
  },
  verifiedText: {
    fontSize: 11,
    fontWeight: "700",
    color: RIDER_THEME.colors.success,
  },
  infoBox: {
    backgroundColor: RIDER_THEME.colors.bg,
    borderRadius: RIDER_THEME.radius.md,
    padding: 10,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  infoLabel: {
    fontSize: 11,
    color: RIDER_THEME.colors.textMuted,
    fontWeight: "600",
  },
  infoValue: {
    fontSize: 13,
    color: RIDER_THEME.colors.text,
    fontWeight: "700",
    marginTop: 2,
  },
  form: {
    gap: 8,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: RIDER_THEME.colors.text,
  },
  input: {
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    borderRadius: RIDER_THEME.radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: RIDER_THEME.colors.text,
    backgroundColor: "#FFFFFF",
  },
  otpPromptTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: RIDER_THEME.colors.text,
  },
  otpHint: {
    fontSize: 11,
    fontWeight: "600",
    color: RIDER_THEME.colors.primary,
  },
  errorText: {
    fontSize: 12,
    fontWeight: "600",
    color: RIDER_THEME.colors.danger,
  },
  primaryBtn: {
    backgroundColor: RIDER_THEME.colors.primary,
    borderRadius: RIDER_THEME.radius.md,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 4,
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    borderRadius: RIDER_THEME.radius.md,
    paddingVertical: 10,
    alignItems: "center",
  },
  secondaryBtnText: {
    color: RIDER_THEME.colors.text,
    fontSize: 13,
    fontWeight: "700",
  },
  logoutBtn: {
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.danger,
    borderRadius: RIDER_THEME.radius.md,
    paddingVertical: 10,
    alignItems: "center",
  },
  logoutBtnText: {
    color: RIDER_THEME.colors.danger,
    fontSize: 13,
    fontWeight: "800",
  },
});

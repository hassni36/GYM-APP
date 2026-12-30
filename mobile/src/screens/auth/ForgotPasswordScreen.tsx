import React, { useEffect, useState } from 'react';
import { Text, StyleSheet, ScrollView, Alert, View, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api, extractApiError } from '../../api/client';
import { AppInput } from '../../components/AppInput';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ScreenHeader } from '../../components/ScreenHeader';
import { COLORS, SPACING } from '../../theme/tokens';

type Props = NativeStackScreenProps<any, 'ForgotPassword'>;

export const ForgotPasswordScreen: React.FC<Props> = ({ navigation }) => {
  const [step, setStep] = useState<'request' | 'verify' | 'reset'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleRequestCode = async () => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return Alert.alert('Valid Email Required', 'Enter your registered email address.');
    }
    setLoading(true);
    setStatusMessage('');
    try {
      const res = await api.post('/auth/forgot-password', { email: cleanEmail });
      setCooldown(res.data?.cooldownSeconds || 60);
      setStep('verify');
      setStatusMessage(res.data?.message || 'Verification code sent to your email.');
    } catch (err) {
      Alert.alert('Unable to Send Code', extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    const cleanCode = code.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return Alert.alert('Invalid Code', 'Enter the 6-digit numeric verification code.');
    }
    setLoading(true);
    setStatusMessage('');
    try {
      const res = await api.post('/auth/verify-reset-otp', {
        email: email.trim(),
        code: cleanCode,
      });
      setStatusMessage(res.data?.message || 'Code verified.');
      setStep('reset');
    } catch (err) {
      Alert.alert('Verification Failed', extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    if (newPassword.length < 6) {
      return Alert.alert('Weak Password', 'New password must be at least 6 characters.');
    }
    if (newPassword !== confirmPassword) {
      return Alert.alert('Mismatch', 'Passwords do not match.');
    }
    setLoading(true);
    try {
      await api.post('/auth/reset-password', {
        email: email.trim(),
        code: code.trim(),
        newPassword,
      });
      Alert.alert('Password Reset Complete', 'You can now sign in with your new password.', [
        { text: 'Sign In', onPress: () => navigation.navigate('Login') },
      ]);
    } catch (err) {
      Alert.alert('Reset Failed', extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Reset Password" onBackPress={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <AppCard>
          <Text style={styles.desc}>
            {step === 'request'
              ? 'Enter your registered email address. We will send a 6-digit verification code valid for 10 minutes.'
              : step === 'verify'
              ? 'Enter the 6-digit verification code sent to your email.'
              : 'Your verification code is confirmed. Choose a strong new password.'}
          </Text>

          {statusMessage ? <Text style={styles.hint}>{statusMessage}</Text> : null}

          <AppInput
            label="Email Address"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            editable={step === 'request'}
            placeholder="name@fitnessfreak.com"
          />

          {step === 'request' ? (
            <AppButton title="Send Verification Code" onPress={handleRequestCode} loading={loading} />
          ) : step === 'verify' ? (
            <>
              <AppInput
                label="6-Digit Verification Code"
                value={code}
                onChangeText={(v) => setCode(v.replace(/[^\d]/g, '').slice(0, 6))}
                keyboardType="number-pad"
                placeholder="123456"
              />
              <AppButton title="Verify Code" onPress={handleVerifyOtp} loading={loading} />
              <View style={styles.resendRow}>
                <TouchableOpacity
                  disabled={cooldown > 0 || loading}
                  onPress={handleRequestCode}
                >
                  <Text style={[styles.resendText, (cooldown > 0 || loading) && styles.disabled]}>
                    {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend verification code'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={loading}
                  onPress={() => {
                    setStep('request');
                    setCode('');
                    setStatusMessage('');
                  }}
                >
                  <Text style={styles.changeEmail}>Change email</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <>
              <AppInput
                label="New Password (min 6 chars)"
                value={newPassword}
                onChangeText={setNewPassword}
                secureTextEntry
                autoCapitalize="none"
              />
              <AppInput
                label="Confirm New Password"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry
                autoCapitalize="none"
              />
              <AppButton title="Update Password" onPress={handleReset} loading={loading} />
            </>
          )}
        </AppCard>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg },
  desc: { color: COLORS.textSecondary, fontSize: 13, marginBottom: SPACING.lg, lineHeight: 19 },
  hint: {
    color: COLORS.primaryBright,
    backgroundColor: COLORS.primaryDim,
    padding: 10,
    borderRadius: 8,
    marginBottom: SPACING.md,
    fontSize: 12,
    fontWeight: '700',
  },
  resendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: SPACING.lg,
  },
  resendText: { color: COLORS.primaryBright, fontSize: 13, fontWeight: '700' },
  changeEmail: { color: COLORS.textSecondary, fontSize: 13, fontWeight: '600' },
  disabled: { color: COLORS.textMuted },
});

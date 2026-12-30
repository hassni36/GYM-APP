import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../../context/AuthContext';
import { extractApiError } from '../../api/client';
import { AppInput } from '../../components/AppInput';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

type Props = NativeStackScreenProps<any, 'Login'>;

export const LoginScreen: React.FC<Props> = ({ navigation }) => {
  const { login, publicConfig } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!email.trim() || !password) {
      Alert.alert('Missing Credentials', 'Please enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      await login(email, password);
    } catch (err) {
      Alert.alert('Login Failed', extractApiError(err, 'Invalid credentials'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.hero}>
            <View style={styles.logoBadge}>
              <Ionicons name="barbell" size={34} color="#041208" />
            </View>
            <Text style={styles.brand}>{publicConfig.gymName}</Text>
            <Text style={styles.tagline}>Performance & Gym Operations Platform</Text>
          </View>

          <AppCard style={styles.card}>
            <Text style={styles.cardTitle}>Sign In</Text>
            <Text style={styles.cardSub}>
              Access your Admin Management Console or Member Fitness Panel
            </Text>

            <AppInput
              label="Email Address"
              value={email}
              onChangeText={setEmail}
              placeholder="name@fitnessfreak.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />

            <View style={{ position: 'relative' }}>
              <AppInput
                label="Password"
                value={password}
                onChangeText={setPassword}
                placeholder="Enter password"
                secureTextEntry={!showPassword}
                autoCapitalize="none"
              />
              <TouchableOpacity
                onPress={() => setShowPassword(!showPassword)}
                style={styles.eyeBtn}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color={COLORS.textSecondary}
                />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              onPress={() => navigation.navigate('ForgotPassword')}
              style={styles.forgotWrap}
            >
              <Text style={styles.linkText}>Forgot Password?</Text>
            </TouchableOpacity>

            <AppButton
              title="Sign In"
              onPress={handleLogin}
              loading={loading}
              icon="log-in-outline"
            />
          </AppCard>

          {publicConfig.registrationEnabled ? (
            <View style={styles.footerRow}>
              <Text style={styles.footerText}>New gym member? </Text>
              <TouchableOpacity onPress={() => navigation.navigate('Register')}>
                <Text style={styles.linkText}>Create Member Account</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <Text style={styles.regDisabled}>
              Self-registration is managed by gym reception. Ask Admin to create your member account.
            </Text>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: SPACING.xl },
  hero: { alignItems: 'center', marginBottom: SPACING.xxl },
  logoBadge: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  brand: { color: COLORS.text, fontSize: 24, fontWeight: '900', letterSpacing: 0.3 },
  tagline: { color: COLORS.textSecondary, fontSize: 13, marginTop: 4 },
  card: { padding: SPACING.xl },
  cardTitle: { color: COLORS.text, fontSize: 20, fontWeight: '800' },
  cardSub: { color: COLORS.textSecondary, fontSize: 13, marginTop: 4, marginBottom: SPACING.lg },
  eyeBtn: { position: 'absolute', right: 14, top: 34, padding: 4 },
  forgotWrap: { alignSelf: 'flex-end', marginBottom: SPACING.lg, marginTop: -4 },
  linkText: { color: COLORS.primaryBright, fontSize: 13, fontWeight: '700' },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: SPACING.xl,
  },
  footerText: { color: COLORS.textSecondary, fontSize: 14 },
  regDisabled: {
    color: COLORS.textMuted,
    fontSize: 12,
    textAlign: 'center',
    marginTop: SPACING.lg,
    lineHeight: 18,
  },
});

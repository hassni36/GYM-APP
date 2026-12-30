import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  Alert,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../../context/AuthContext';
import { extractApiError } from '../../api/client';
import { AppInput } from '../../components/AppInput';
import { AppButton } from '../../components/AppButton';
import { AppCard } from '../../components/AppCard';
import { ScreenHeader } from '../../components/ScreenHeader';
import { COLORS, SPACING } from '../../theme/tokens';

type Props = NativeStackScreenProps<any, 'Register'>;

export const RegisterScreen: React.FC<Props> = ({ navigation }) => {
  const { register } = useAuth();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [age, setAge] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    if (!fullName.trim() || !email.trim() || !phone.trim() || password.length < 6) {
      Alert.alert(
        'Incomplete Details',
        'Full name, valid email, phone number, and password (min 6 chars) are required.'
      );
      return;
    }
    setLoading(true);
    try {
      await register({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        whatsappNumber: whatsappNumber.trim() || phone.trim(),
        whatsappConsent,
        password,
        gender,
        age: age ? Number(age) : null,
        address: address.trim(),
      });
    } catch (err) {
      Alert.alert('Registration Failed', extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Member Registration" onBackPress={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <AppCard>
          <AppInput label="Full Name" value={fullName} onChangeText={setFullName} placeholder="Ali Raza" />
          <AppInput
            label="Email Address"
            value={email}
            onChangeText={setEmail}
            placeholder="ali@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
          />
          <AppInput
            label="Phone Number"
            value={phone}
            onChangeText={setPhone}
            placeholder="+923001234567"
            keyboardType="phone-pad"
          />
          <AppInput
            label="WhatsApp Number (optional if same)"
            value={whatsappNumber}
            onChangeText={setWhatsappNumber}
            placeholder="+923001234567"
            keyboardType="phone-pad"
          />

          <Text style={styles.label}>GENDER</Text>
          <View style={styles.genderRow}>
            {(['male', 'female', 'other'] as const).map((g) => (
              <TouchableOpacity
                key={g}
                onPress={() => setGender(g)}
                style={[styles.chip, gender === g && styles.chipActive]}
              >
                <Text style={[styles.chipText, gender === g && styles.chipTextActive]}>
                  {g.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <AppInput
            label="Age (optional)"
            value={age}
            onChangeText={setAge}
            placeholder="25"
            keyboardType="number-pad"
          />
          <AppInput label="Address (optional)" value={address} onChangeText={setAddress} placeholder="City, Sector" />
          <AppInput
            label="Password (min 6 characters)"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="Create a secure password"
          />

          <View style={styles.consentRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.consentTitle}>WhatsApp Updates Consent</Text>
              <Text style={styles.consentSub}>
                Receive fee reminders, expiry alerts, and gym announcements via WhatsApp.
              </Text>
            </View>
            <Switch
              value={whatsappConsent}
              onValueChange={setWhatsappConsent}
              trackColor={{ false: COLORS.border, true: COLORS.primary }}
              thumbColor={COLORS.white}
            />
          </View>

          <AppButton title="Create Member Account" onPress={handleRegister} loading={loading} />
        </AppCard>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, paddingBottom: 40 },
  label: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    letterSpacing: 0.6,
  },
  genderRow: { flexDirection: 'row', gap: 8, marginBottom: SPACING.md },
  chip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  chipActive: { borderColor: COLORS.primary, backgroundColor: COLORS.primaryDim },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACING.lg,
    backgroundColor: COLORS.surfaceElevated,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  consentTitle: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  consentSub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
});

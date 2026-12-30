import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Switch,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppInput } from '../../components/AppInput';
import { AppButton } from '../../components/AppButton';
import { StatusBadge } from '../../components/StatusBadge';
import { ImageUploadField } from '../../components/ImageUploadField';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

export const AdminSettingsScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const { user, logout, refreshPublicConfig, refreshProfile } = useAuth();
  const [gymName, setGymName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [adminAvatarUrl, setAdminAvatarUrl] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [timings, setTimings] = useState('');
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [expiryWarningDays, setExpiryWarningDays] = useState('7');
  const [waStatus, setWaStatus] = useState<any>({});
  const [integrations, setIntegrations] = useState<any>({});

  const [adminName, setAdminName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changingPass, setChangingPass] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/admin/settings');
      const s = res.data.data.settings;
      const ap = res.data.data.adminProfile;
      setGymName(s.gymName || '');
      setLogoUrl(s.logoUrl || '');
      setAdminAvatarUrl(ap?.avatarUrl || '');
      setPhone(s.phone || '');
      setWhatsappNumber(s.whatsappNumber || '');
      setEmail(s.email || '');
      setAddress(s.address || '');
      setTimings(s.timings || '');
      setRegistrationEnabled(Boolean(s.registrationEnabled));
      setExpiryWarningDays(String(s.expiryWarningDays || 7));
      setWaStatus(res.data.data.whatsappStatus || {});
      setIntegrations(res.data.data.integrations || {});
      setAdminName(ap?.fullName || '');
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const saveSettings = async () => {
    if (!gymName.trim()) {
      return Alert.alert('Required', 'Gym Name cannot be empty.');
    }
    setSaving(true);
    try {
      await api.put('/admin/settings', {
        gymName: gymName.trim(),
        phone: phone.trim(),
        whatsappNumber: whatsappNumber.trim(),
        email: email.trim(),
        address: address.trim(),
        timings: timings.trim(),
        registrationEnabled,
        expiryWarningDays: Number(expiryWarningDays) || 7,
      });
      await api.put('/admin/profile', { fullName: adminName.trim() || user?.name });
      await Promise.all([refreshPublicConfig(), refreshProfile()]);
      Alert.alert('Saved', 'Gym & Admin settings updated.');
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async () => {
    if (!currentPassword || newPassword.length < 6) {
      return Alert.alert('Invalid', 'Enter current password and new password (min 6 chars).');
    }
    setChangingPass(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      Alert.alert('Success', 'Admin password updated.');
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setChangingPass(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Gym & Admin Settings" onMenuPress={onOpenMenu} />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={COLORS.primary}
          />
        }
      >
        {loading ? (
          <SkeletonLoader count={3} />
        ) : (
          <>
            <AppCard>
              <Text style={styles.sectionTitle}>External Integrations</Text>
              <View style={styles.statusRow}>
                <Text style={styles.sub}>WhatsApp Cloud API ({waStatus.apiVersion || 'v21.0'})</Text>
                <StatusBadge
                  status={waStatus.configured ? 'active' : 'pending'}
                  label={waStatus.configured ? 'CONFIGURED' : 'FALLBACK MODE'}
                />
              </View>
              <View style={styles.statusRow}>
                <Text style={styles.sub}>Email OTP Recovery</Text>
                <StatusBadge
                  status={integrations.emailOtpConfigured ? 'active' : 'pending'}
                  label={integrations.emailOtpConfigured ? 'CONFIGURED' : 'NOT SET'}
                />
              </View>
              <View style={styles.statusRow}>
                <Text style={styles.sub}>Cloud Image Storage</Text>
                <StatusBadge
                  status={integrations.storageConfigured ? 'active' : 'pending'}
                  label={integrations.storageConfigured ? 'ENABLED' : 'NOT SET'}
                />
              </View>
            </AppCard>

            <AppCard>
              <Text style={styles.sectionTitle}>Branding & Profile Photos</Text>
              <ImageUploadField
                label="Gym Logo"
                imageUrl={logoUrl}
                uploadEndpoint="/admin/settings/logo"
                deleteEndpoint="/admin/settings/logo"
                fallbackIcon="barbell-outline"
                circular={false}
                onUpdated={(url) => {
                  setLogoUrl(url);
                  refreshPublicConfig();
                }}
              />
              <ImageUploadField
                label="Admin Avatar"
                imageUrl={adminAvatarUrl}
                uploadEndpoint="/admin/profile/avatar"
                deleteEndpoint="/admin/profile/avatar"
                fallbackInitials={(adminName || user?.name || 'AD').slice(0, 2).toUpperCase()}
                onUpdated={(url) => {
                  setAdminAvatarUrl(url);
                  refreshProfile();
                }}
              />
            </AppCard>

            <AppCard>
              <Text style={styles.sectionTitle}>Gym Information</Text>
              <AppInput label="Gym Name" value={gymName} onChangeText={setGymName} />
              <AppInput label="Gym Phone" value={phone} onChangeText={setPhone} />
              <AppInput
                label="Gym WhatsApp Number"
                value={whatsappNumber}
                onChangeText={setWhatsappNumber}
              />
              <AppInput label="Gym Email" value={email} onChangeText={setEmail} />
              <AppInput label="Address" value={address} onChangeText={setAddress} />
              <AppInput label="Timings" value={timings} onChangeText={setTimings} />
              <AppInput
                label="Expiry Alert Window (Days)"
                value={expiryWarningDays}
                onChangeText={setExpiryWarningDays}
                keyboardType="number-pad"
              />
              <View style={styles.switchRow}>
                <Text style={{ color: COLORS.text, fontWeight: '700' }}>
                  Allow Member Self-Registration
                </Text>
                <Switch
                  value={registrationEnabled}
                  onValueChange={setRegistrationEnabled}
                  trackColor={{ false: COLORS.border, true: COLORS.primary }}
                />
              </View>
              <AppInput label="Admin Profile Name" value={adminName} onChangeText={setAdminName} />
              <AppButton title="Save All Settings" onPress={saveSettings} loading={saving} />
            </AppCard>

            <AppCard>
              <Text style={styles.sectionTitle}>Change Admin Password</Text>
              <AppInput
                label="Current Password"
                value={currentPassword}
                onChangeText={setCurrentPassword}
                secureTextEntry
              />
              <AppInput
                label="New Password"
                value={newPassword}
                onChangeText={setNewPassword}
                secureTextEntry
              />
              <AppButton
                title="Update Password"
                variant="secondary"
                onPress={changePassword}
                loading={changingPass}
              />
            </AppCard>

            <AppButton
              title="Secure Logout"
              variant="danger"
              icon="log-out-outline"
              onPress={handleLogout}
              loading={loggingOut}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  sectionTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginBottom: 10 },
  sub: { color: COLORS.textSecondary, fontSize: 12 },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
});

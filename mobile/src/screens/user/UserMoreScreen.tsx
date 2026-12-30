import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Switch,
  Linking,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppInput } from '../../components/AppInput';
import { AppButton } from '../../components/AppButton';
import { StatusBadge } from '../../components/StatusBadge';
import { ImageUploadField } from '../../components/ImageUploadField';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

export const UserMoreScreen: React.FC = () => {
  const { logout, refreshProfile } = useAuth();
  const route = useRoute<any>();
  const [section, setSection] = useState<'profile' | 'whatsapp' | 'notifications' | 'settings'>('profile');

  useEffect(() => {
    if (route.params?.section) {
      setSection(route.params.section);
    }
  }, [route.params?.section]);

  const [member, setMember] = useState<any>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [address, setAddress] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [pushEnabled, setPushEnabled] = useState(true);

  const [waInfo, setWaInfo] = useState<any>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [changingPass, setChangingPass] = useState(false);
  const [markingRead, setMarkingRead] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const load = useCallback(async () => {
    try {
      const [pRes, wRes, nRes] = await Promise.all([
        api.get('/member/profile'),
        api.get('/member/whatsapp'),
        api.get('/member/notifications'),
      ]);
      const m = pRes.data.data.member;
      setMember(m);
      setFullName(m.fullName || '');
      setPhone(m.phone || '');
      setWhatsappNumber(m.whatsappNumber || '');
      setAddress(m.address || '');
      setWhatsappConsent(Boolean(m.whatsappConsent));
      setPushEnabled(m.notificationPreferences?.pushEnabled ?? true);
      setWaInfo(wRes.data.data);
      setNotifications(nRes.data.data || []);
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

  const saveProfile = async () => {
    if (!fullName.trim() || !phone.trim()) {
      return Alert.alert('Required Fields', 'Full Name and Phone Number are required.');
    }
    setSavingProfile(true);
    try {
      await api.put('/member/profile', {
        fullName: fullName.trim(),
        phone: phone.trim(),
        whatsappNumber: whatsappNumber.trim(),
        address: address.trim(),
        whatsappConsent,
        notificationPreferences: { pushEnabled },
      });
      await refreshProfile();
      Alert.alert('Saved', 'Profile & communication preferences updated.');
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setSavingProfile(false);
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
      Alert.alert('Success', 'Password updated.');
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setChangingPass(false);
    }
  };

  const markAllRead = async () => {
    setMarkingRead('all');
    try {
      await api.post('/member/notifications/read-all');
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setMarkingRead(null);
    }
  };

  const markSingleRead = async (id: string) => {
    setMarkingRead(id);
    try {
      await api.patch(`/member/notifications/${id}/read`);
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setMarkingRead(null);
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
      <ScreenHeader title="Profile, WhatsApp & Alerts" />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabBar}>
        {[
          { key: 'profile', label: 'My Profile' },
          { key: 'whatsapp', label: 'WhatsApp Gym' },
          { key: 'notifications', label: `Inbox (${notifications.filter((n) => !n.isRead).length})` },
          { key: 'settings', label: 'Settings' },
        ].map((t) => (
          <TouchableOpacity
            key={t.key}
            onPress={() => setSection(t.key as any)}
            style={[styles.chip, section === t.key && styles.chipActive]}
          >
            <Text style={[styles.chipText, section === t.key && styles.chipTextActive]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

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
        ) : section === 'profile' ? (
          <AppCard>
            <Text style={styles.title}>{member?.fullName}</Text>
            <Text style={styles.sub}>
              Member ID: {member?.memberCode} • Joined:{' '}
              {member?.registrationDate ? new Date(member.registrationDate).toLocaleDateString() : '-'}
            </Text>
            <Text style={[styles.sub, { marginBottom: 14 }]}>Email: {member?.email}</Text>

            <ImageUploadField
              label="Profile Picture"
              imageUrl={member?.profilePicture}
              uploadEndpoint="/member/profile/avatar"
              deleteEndpoint="/member/profile/avatar"
              fallbackInitials={String(member?.fullName || 'M').slice(0, 2).toUpperCase()}
              onUpdated={async () => {
                await refreshProfile();
                load();
              }}
            />

            <AppInput label="Full Name *" value={fullName} onChangeText={setFullName} />
            <AppInput label="Phone Number *" value={phone} onChangeText={setPhone} />
            <AppInput label="WhatsApp Number" value={whatsappNumber} onChangeText={setWhatsappNumber} />
            <AppInput label="Address" value={address} onChangeText={setAddress} />
            <AppButton
              title="Update Allowed Profile Info"
              onPress={saveProfile}
              loading={savingProfile}
            />
          </AppCard>
        ) : section === 'whatsapp' ? (
          <AppCard highlight>
            <Text style={styles.title}>Contact {waInfo?.gymName || 'Gym'} on WhatsApp</Text>
            <Text style={styles.sub}>
              Official Gym WhatsApp: {waInfo?.gymWhatsAppNumber || 'Not configured'}
            </Text>

            <View style={{ gap: 10, marginTop: 16 }}>
              <AppButton
                title="Chat on WhatsApp (General Inquiry)"
                variant="whatsapp"
                icon="logo-whatsapp"
                onPress={() => waInfo?.quickLinks?.general && Linking.openURL(waInfo.quickLinks.general)}
              />
              <AppButton
                title="Ask About Membership Renewal"
                variant="secondary"
                icon="refresh"
                onPress={() => waInfo?.quickLinks?.renewal && Linking.openURL(waInfo.quickLinks.renewal)}
              />
              <AppButton
                title="Ask About Pending Fees"
                variant="ghost"
                icon="cash-outline"
                onPress={() => waInfo?.quickLinks?.pendingFee && Linking.openURL(waInfo.quickLinks.pendingFee)}
              />
            </View>
          </AppCard>
        ) : section === 'notifications' ? (
          <>
            {notifications.some((n) => !n.isRead) ? (
              <AppButton
                title="Mark All as Read"
                variant="secondary"
                compact
                loading={markingRead === 'all'}
                disabled={Boolean(markingRead)}
                onPress={markAllRead}
              />
            ) : null}
            {notifications.length === 0 ? (
              <AppCard>
                <Text style={styles.sub}>Your notification inbox is empty.</Text>
              </AppCard>
            ) : (
              notifications.map((n) => (
                <TouchableOpacity
                  key={n._id}
                  disabled={Boolean(markingRead)}
                  onPress={() => !n.isRead && markSingleRead(n._id)}
                >
                  <AppCard highlight={!n.isRead}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.nTitle}>{n.title}</Text>
                      <StatusBadge status={n.isRead ? 'read' : 'pending'} label={n.isRead ? 'READ' : 'NEW'} />
                    </View>
                    <Text style={styles.nBody}>{n.body}</Text>
                    <Text style={styles.meta}>{new Date(n.createdAt).toLocaleString()}</Text>
                  </AppCard>
                </TouchableOpacity>
              ))
            )}
          </>
        ) : (
          <>
            <AppCard>
              <Text style={styles.title}>Preferences</Text>
              <View style={styles.switchRow}>
                <Text style={styles.switchLbl}>WhatsApp Notifications Consent</Text>
                <Switch
                  value={whatsappConsent}
                  onValueChange={setWhatsappConsent}
                  trackColor={{ false: COLORS.border, true: COLORS.primary }}
                />
              </View>
              <View style={styles.switchRow}>
                <Text style={styles.switchLbl}>Push Notifications</Text>
                <Switch
                  value={pushEnabled}
                  onValueChange={setPushEnabled}
                  trackColor={{ false: COLORS.border, true: COLORS.primary }}
                />
              </View>
              <AppButton title="Save Preferences" onPress={saveProfile} loading={savingProfile} />
            </AppCard>

            <AppCard>
              <Text style={styles.title}>Change Password</Text>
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
  tabBar: { flexGrow: 0, paddingHorizontal: SPACING.lg, paddingVertical: SPACING.sm },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  title: { color: COLORS.text, fontSize: 17, fontWeight: '800', marginBottom: 6 },
  sub: { color: COLORS.textSecondary, fontSize: 13 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  nTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800', flex: 1, marginRight: 8 },
  nBody: { color: COLORS.textSecondary, fontSize: 13, marginTop: 4 },
  meta: { color: COLORS.textMuted, fontSize: 11, marginTop: 6 },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  switchLbl: { color: COLORS.text, fontSize: 14, fontWeight: '600' },
});

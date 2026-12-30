import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onNavigateTab: (tabName: string, params?: any) => void;
}

export const UserDashboardScreen: React.FC<Props> = ({ onNavigateTab }) => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/member/dashboard');
      setData(res.data.data);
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

  const cur = data?.gym?.currencySymbol || 'Rs.';
  const m = data?.member;
  const mem = data?.membership;
  const pay = data?.paymentSummary;

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Member Home"
        subtitle={data?.gym?.gymName || 'Fitness Freak'}
        rightAction={
          <TouchableOpacity
            onPress={() => onNavigateTab('More', { section: 'notifications' })}
            style={styles.bellBtn}
          >
            <Ionicons name="notifications-outline" size={20} color={COLORS.text} />
            {(data?.unreadNotifications || 0) > 0 ? (
              <View style={styles.dot}>
                <Text style={styles.dotText}>{data.unreadNotifications}</Text>
              </View>
            ) : null}
          </TouchableOpacity>
        }
      />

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
        {loading || !data ? (
          <SkeletonLoader count={4} />
        ) : (
          <>
            {/* Welcome Card */}
            <AppCard highlight>
              <View style={styles.rowBetween}>
                <View style={styles.avatarCircle}>
                  {m.profilePicture ? (
                    <Image source={{ uri: m.profilePicture }} style={styles.avatarImg} />
                  ) : (
                    <Text style={styles.avatarInitials}>
                      {String(m.fullName || 'M').slice(0, 2).toUpperCase()}
                    </Text>
                  )}
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.welcome}>Welcome back,</Text>
                  <Text style={styles.memberName}>{m.fullName}</Text>
                  <Text style={styles.memberCode}>ID: {m.memberCode}</Text>
                </View>
                <StatusBadge status={m.status} />
              </View>
            </AppCard>

            {/* Pending Fee Alert */}
            {pay && pay.remainingBalance > 0 ? (
              <TouchableOpacity onPress={() => onNavigateTab('Fees & Plan', { tab: 'payments' })}>
                <AppCard style={styles.pendingBanner}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.pendingTitle}>Pending Fee Balance</Text>
                      <Text style={styles.pendingSub}>
                        Remaining: {cur} {pay.remainingBalance.toLocaleString()} • Tap to view receipts or submit confirmation
                      </Text>
                    </View>
                    <Ionicons name="alert-circle" size={26} color={COLORS.warning} />
                  </View>
                </AppCard>
              </TouchableOpacity>
            ) : null}

            {/* Membership Status Card */}
            <AppCard>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Current Membership</Text>
                <StatusBadge status={mem?.status || 'none'} />
              </View>
              {mem ? (
                <View style={{ marginTop: 10, gap: 6 }}>
                  <Text style={styles.pkgName}>{mem.packageName}</Text>
                  {mem.status === 'frozen' ? (
                    <View style={styles.frozenBanner}>
                      <Text style={styles.frozenTitle}>
                        Membership Frozen ({mem.remainingDays} Paid Days Preserved)
                      </Text>
                      <Text style={styles.frozenSub}>
                        Your expiry countdown is paused until Gym Admin manually unfreezes your plan. Attendance check-ins are paused while frozen.
                      </Text>
                    </View>
                  ) : (
                    <View style={styles.memGrid}>
                      <View style={styles.memBox}>
                        <Text style={styles.memLbl}>Remaining Days</Text>
                        <Text style={[styles.memVal, { color: COLORS.primaryBright }]}>
                          {mem.remainingDays} Days
                        </Text>
                      </View>
                      <View style={styles.memBox}>
                        <Text style={styles.memLbl}>Expiry Date</Text>
                        <Text style={styles.memVal}>
                          {new Date(mem.expiryDate).toLocaleDateString()}
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              ) : (
                <Text style={styles.sub}>No active membership assigned yet.</Text>
              )}
            </AppCard>

            {/* Quick Access: Wallet, AI Coach, Workout, Diet, Attendance, WhatsApp */}
            <View style={styles.quickGrid}>
              <TouchableOpacity
                style={[styles.quickTile, { borderColor: COLORS.primary }]}
                onPress={() => onNavigateTab('Wallet')}
              >
                <Ionicons name="qr-code" size={24} color={COLORS.primaryBright} />
                <Text style={styles.qTitle}>Wallet & QR Pass</Text>
                <Text style={styles.qSub}>Digital Card & Check-in</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.quickTile, { borderColor: COLORS.info }]}
                onPress={() => onNavigateTab('AI Coach')}
              >
                <Ionicons name="sparkles" size={24} color={COLORS.info} />
                <Text style={styles.qTitle}>AI Fitness Coach</Text>
                <Text style={styles.qSub}>Ask About Your Plan</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickTile}
                onPress={() => onNavigateTab('Plans', { tab: 'workout' })}
              >
                <Ionicons name="barbell" size={24} color={COLORS.primaryBright} />
                <Text style={styles.qTitle}>Workout Plan</Text>
                <Text style={styles.qSub}>{data.workoutPlansCount} Assigned</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickTile}
                onPress={() => onNavigateTab('Plans', { tab: 'diet' })}
              >
                <Ionicons name="nutrition" size={24} color={COLORS.info} />
                <Text style={styles.qTitle}>Diet Plan</Text>
                <Text style={styles.qSub}>{data.dietPlansCount} Assigned</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickTile}
                onPress={() => onNavigateTab('Attendance')}
              >
                <Ionicons name="calendar" size={24} color={COLORS.warning} />
                <Text style={styles.qTitle}>Attendance</Text>
                <Text style={styles.qSub}>
                  {data.attendance.presentToday ? 'Checked In Today' : `${data.attendance.totalAttendance} Visits`}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.quickTile}
                onPress={() => onNavigateTab('More', { section: 'whatsapp' })}
              >
                <Ionicons name="logo-whatsapp" size={24} color={COLORS.whatsapp} />
                <Text style={styles.qTitle}>Gym WhatsApp</Text>
                <Text style={styles.qSub}>Chat with Gym</Text>
              </TouchableOpacity>
            </View>

            {/* Latest Notifications */}
            <AppCard>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Latest Notifications</Text>
                <TouchableOpacity onPress={() => onNavigateTab('More', { section: 'notifications' })}>
                  <Text style={styles.link}>View All</Text>
                </TouchableOpacity>
              </View>
              {(data.latestNotifications || []).length === 0 ? (
                <Text style={styles.sub}>No notifications yet.</Text>
              ) : (
                data.latestNotifications.map((n: any) => (
                  <View key={n._id} style={styles.notifRow}>
                    <Text style={styles.nTitle}>{n.title}</Text>
                    <Text style={styles.nBody}>{n.body}</Text>
                  </View>
                ))
              )}
            </AppCard>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  bellBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: COLORS.danger,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  dotText: { color: COLORS.white, fontSize: 10, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  avatarCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: COLORS.primaryDim,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: '100%', height: '100%' },
  avatarInitials: { color: COLORS.primaryBright, fontSize: 17, fontWeight: '900' },
  welcome: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '600' },
  memberName: { color: COLORS.text, fontSize: 22, fontWeight: '900', marginTop: 2 },
  memberCode: { color: COLORS.primaryBright, fontSize: 13, fontWeight: '800', marginTop: 4 },
  pendingBanner: { borderColor: COLORS.warning, backgroundColor: '#1E170A' },
  pendingTitle: { color: COLORS.warning, fontSize: 15, fontWeight: '800' },
  pendingSub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 3 },
  cardTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  pkgName: { color: COLORS.primaryBright, fontSize: 17, fontWeight: '900' },
  memGrid: { flexDirection: 'row', gap: 10, marginTop: 4 },
  memBox: {
    flex: 1,
    backgroundColor: COLORS.surfaceElevated,
    padding: 10,
    borderRadius: RADIUS.md,
  },
  memLbl: { color: COLORS.textMuted, fontSize: 11 },
  memVal: { color: COLORS.text, fontSize: 15, fontWeight: '800', marginTop: 3 },
  frozenBanner: {
    marginTop: 4,
    padding: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.infoBg,
    borderWidth: 1,
    borderColor: COLORS.info,
  },
  frozenTitle: { color: COLORS.info, fontSize: 14, fontWeight: '800' },
  frozenSub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 },
  sub: { color: COLORS.textSecondary, fontSize: 13, marginTop: 6 },
  quickGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  quickTile: {
    flex: 1,
    minWidth: '46%',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  qTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800', marginTop: 10 },
  qSub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  link: { color: COLORS.primaryBright, fontSize: 12, fontWeight: '700' },
  notifRow: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.border, marginTop: 8 },
  nTitle: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  nBody: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
});

import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  RefreshControl,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { StatTile } from '../../components/StatTile';
import { AppCard } from '../../components/AppCard';
import { RevenueChart } from '../../components/RevenueChart';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

export type AdminRouteKey =
  | 'dashboard'
  | 'members'
  | 'memberships'
  | 'payments'
  | 'attendance'
  | 'qrScanner'
  | 'workouts'
  | 'diets'
  | 'whatsapp'
  | 'aiAssistant'
  | 'notifications'
  | 'reports'
  | 'auditLogs'
  | 'settings';

interface Props {
  onOpenMenu: () => void;
  onNavigate: (route: AdminRouteKey, params?: any) => void;
}

export const AdminDashboardScreen: React.FC<Props> = ({ onOpenMenu, onNavigate }) => {
  const { publicConfig } = useAuth();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const cur = publicConfig.currencySymbol || 'Rs.';

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await api.get('/admin/dashboard');
      setData(res.data.data);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const stats = data?.stats || {};

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Admin Dashboard"
        subtitle={publicConfig.gymName}
        onMenuPress={onOpenMenu}
        rightAction={
          <TouchableOpacity onPress={() => onNavigate('whatsapp')} style={styles.waPill}>
            <Ionicons name="logo-whatsapp" size={16} color="#041208" />
            <Text style={styles.waPillText}>Bulk WA</Text>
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
        {loading ? (
          <SkeletonLoader count={4} />
        ) : error ? (
          <AppCard>
            <Text style={{ color: COLORS.danger, fontWeight: '700' }}>{error}</Text>
          </AppCard>
        ) : (
          <>
            {/* Quick Actions */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.quickRow}>
              {[
                { label: 'Scan QR', icon: 'qr-code', route: 'qrScanner' as AdminRouteKey },
                { label: 'AI Analyst', icon: 'sparkles', route: 'aiAssistant' as AdminRouteKey },
                { label: 'Add Member', icon: 'person-add', route: 'members' as AdminRouteKey },
                { label: 'Record Fee', icon: 'cash', route: 'payments' as AdminRouteKey },
                { label: 'Attendance', icon: 'checkmark-done', route: 'attendance' as AdminRouteKey },
                { label: 'WhatsApp', icon: 'logo-whatsapp', route: 'whatsapp' as AdminRouteKey },
                { label: 'Notify All', icon: 'notifications', route: 'notifications' as AdminRouteKey },
                { label: 'Reports', icon: 'document-text', route: 'reports' as AdminRouteKey },
              ].map((q) => (
                <TouchableOpacity
                  key={q.label}
                  onPress={() => onNavigate(q.route)}
                  style={styles.quickBtn}
                >
                  <Ionicons name={q.icon as any} size={18} color={COLORS.primaryBright} />
                  <Text style={styles.quickLabel}>{q.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {/* Primary KPI Grid */}
            <View style={styles.grid}>
              <StatTile label="Total Members" value={stats.totalMembers ?? 0} icon="people" />
              <StatTile
                label="Active Members"
                value={stats.activeMembers ?? 0}
                icon="pulse"
                accent={COLORS.primaryBright}
              />
              <StatTile
                label="Inactive Members"
                value={stats.inactiveMembers ?? 0}
                icon="person-remove"
                accent={COLORS.textMuted}
              />
              <StatTile
                label="Expired Plans"
                value={stats.expiredMemberships ?? 0}
                icon="alert-circle"
                accent={COLORS.danger}
              />
              <StatTile
                label="Today Attendance"
                value={stats.todayAttendance ?? 0}
                icon="checkmark-circle"
                accent={COLORS.info}
                sublabel={`Month: ${stats.monthlyAttendance ?? 0}`}
              />
              <StatTile
                label="Monthly Revenue"
                value={`${cur} ${(stats.totalMonthlyRevenue ?? 0).toLocaleString()}`}
                icon="trending-up"
                accent={COLORS.primaryBright}
              />
              <StatTile
                label="Pending Fees"
                value={`${cur} ${(stats.totalPendingFees ?? 0).toLocaleString()}`}
                icon="wallet"
                accent={COLORS.warning}
              />
              <StatTile
                label="New This Month"
                value={stats.newRegistrations ?? 0}
                icon="sparkles"
                accent={COLORS.primary}
                sublabel={`Expiring: ${stats.expiringSoonCount ?? 0}`}
              />
            </View>

            {/* Revenue Analytics Chart */}
            <AppCard style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Monthly Income Analytics</Text>
                <TouchableOpacity onPress={() => onNavigate('reports')}>
                  <Text style={styles.link}>Full Reports</Text>
                </TouchableOpacity>
              </View>
              <RevenueChart data={data?.revenueChart || []} currency={cur} />
            </AppCard>

            {/* Membership Statistics */}
            <AppCard style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Membership Statistics</Text>
              <View style={styles.barRow}>
                <View style={styles.statPill}>
                  <Text style={[styles.statNum, { color: COLORS.primaryBright }]}>
                    {data?.membershipStats?.active ?? 0}
                  </Text>
                  <Text style={styles.statLbl}>Active</Text>
                </View>
                <View style={styles.statPill}>
                  <Text style={[styles.statNum, { color: COLORS.info }]}>
                    {data?.membershipStats?.frozen ?? 0}
                  </Text>
                  <Text style={styles.statLbl}>Frozen</Text>
                </View>
                <View style={styles.statPill}>
                  <Text style={[styles.statNum, { color: COLORS.warning }]}>
                    {data?.membershipStats?.expiringSoon ?? 0}
                  </Text>
                  <Text style={styles.statLbl}>Expiring</Text>
                </View>
                <View style={styles.statPill}>
                  <Text style={[styles.statNum, { color: COLORS.danger }]}>
                    {data?.membershipStats?.expired ?? 0}
                  </Text>
                  <Text style={styles.statLbl}>Expired</Text>
                </View>
              </View>
            </AppCard>

            {/* Pending Payment Alerts */}
            <AppCard style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Pending Payment Alerts</Text>
                <TouchableOpacity onPress={() => onNavigate('whatsapp')}>
                  <Text style={styles.link}>Remind via WhatsApp</Text>
                </TouchableOpacity>
              </View>
              {(data?.pendingPaymentAlerts || []).length === 0 ? (
                <Text style={styles.emptyMini}>All member dues are cleared.</Text>
              ) : (
                data.pendingPaymentAlerts.map((p: any) => (
                  <View key={p._id} style={styles.listRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{p.member?.fullName || 'Member'}</Text>
                      <Text style={styles.rowSub}>
                        {p.member?.memberCode} • Receipt {p.receiptNumber}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[styles.amountText, { color: COLORS.warning }]}>
                        {cur} {p.remainingAmount?.toLocaleString()}
                      </Text>
                      <StatusBadge status={p.status} />
                    </View>
                  </View>
                ))
              )}
            </AppCard>

            {/* Expiring Soon */}
            <AppCard style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Memberships Expiring Soon</Text>
                <TouchableOpacity onPress={() => onNavigate('memberships')}>
                  <Text style={styles.link}>Manage</Text>
                </TouchableOpacity>
              </View>
              {(data?.expiringSoon || []).length === 0 ? (
                <Text style={styles.emptyMini}>No memberships expiring soon.</Text>
              ) : (
                data.expiringSoon.map((r: any) => (
                  <View key={r._id} style={styles.listRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{r.member?.fullName}</Text>
                      <Text style={styles.rowSub}>
                        {r.packageName} • Expires {new Date(r.expiryDate).toLocaleDateString()}
                      </Text>
                    </View>
                    <StatusBadge status="expiring_soon" label="EXPIRING" />
                  </View>
                ))
              )}
            </AppCard>

            {/* Recent Registrations & Payments */}
            <AppCard style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Recent Registrations</Text>
              {(data?.recentRegistrations || []).map((m: any) => (
                <View key={m._id} style={styles.listRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{m.fullName}</Text>
                    <Text style={styles.rowSub}>
                      {m.memberCode} • {m.phone}
                    </Text>
                  </View>
                  <StatusBadge status={m.status} />
                </View>
              ))}
            </AppCard>

            <AppCard style={styles.sectionCard}>
              <Text style={styles.sectionTitle}>Recent Payments</Text>
              {(data?.recentPayments || []).map((p: any) => (
                <View key={p._id} style={styles.listRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{p.member?.fullName}</Text>
                    <Text style={styles.rowSub}>
                      {p.method?.toUpperCase()} • {new Date(p.paymentDate).toLocaleDateString()}
                    </Text>
                  </View>
                  <Text style={[styles.amountText, { color: COLORS.primaryBright }]}>
                    +{cur} {p.paidAmount?.toLocaleString()}
                  </Text>
                </View>
              ))}
            </AppCard>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, paddingBottom: 40, gap: SPACING.md },
  waPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.whatsapp,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    gap: 5,
  },
  waPillText: { color: '#041208', fontSize: 12, fontWeight: '800' },
  quickRow: { flexGrow: 0, marginBottom: 4 },
  quickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    marginRight: 8,
  },
  quickLabel: { color: COLORS.text, fontSize: 13, fontWeight: '700' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
  sectionCard: { marginTop: 2 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginBottom: 6 },
  link: { color: COLORS.primaryBright, fontSize: 12, fontWeight: '700' },
  barRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  statPill: {
    flex: 1,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statNum: { fontSize: 20, fontWeight: '900' },
  statLbl: { color: COLORS.textSecondary, fontSize: 11, marginTop: 2 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  rowTitle: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  rowSub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  amountText: { fontSize: 14, fontWeight: '800', marginBottom: 4 },
  emptyMini: { color: COLORS.textMuted, fontSize: 13, paddingVertical: 8 },
});

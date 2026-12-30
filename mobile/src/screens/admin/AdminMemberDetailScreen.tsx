import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, StyleSheet, Alert, RefreshControl, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { ConfirmModal } from '../../components/ConfirmModal';
import { ImageUploadField } from '../../components/ImageUploadField';
import { MembershipCard } from '../../components/MembershipCard';
import { WalletData } from '../../types';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  memberId: string;
  onBack: () => void;
}

export const AdminMemberDetailScreen: React.FC<Props> = ({ memberId, onBack }) => {
  const { publicConfig } = useAuth();
  const cur = publicConfig.currencySymbol || 'Rs.';
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [freezeAction, setFreezeAction] = useState<'freeze' | 'unfreeze' | null>(null);
  const [togglingFreeze, setTogglingFreeze] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [walletData, setWalletData] = useState<WalletData | null>(null);
  const [loadingWallet, setLoadingWallet] = useState(false);

  const openMemberWallet = async () => {
    setWalletModalOpen(true);
    setLoadingWallet(true);
    try {
      const res = await api.get(`/admin/members/${memberId}/wallet`);
      setWalletData(res.data.data);
    } catch (err) {
      Alert.alert('Wallet Error', extractApiError(err));
      setWalletModalOpen(false);
    } finally {
      setLoadingWallet(false);
    }
  };

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/admin/members/${memberId}`);
      setDetail(res.data.data);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [memberId]);

  useEffect(() => {
    load();
  }, [load]);

  const m = detail?.member;
  const cm = m?.currentMembership;

  const confirmFreezeAction = async () => {
    if (!cm || !freezeAction) return;
    setTogglingFreeze(true);
    try {
      await api.post(`/admin/memberships/${cm._id}/${freezeAction}`, {});
      setFreezeAction(null);
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setTogglingFreeze(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title={m?.fullName || 'Member Profile'}
        subtitle={m?.memberCode}
        onBackPress={onBack}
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
        {loading || !detail ? (
          <SkeletonLoader count={4} />
        ) : (
          <>
            <AppCard highlight>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <Text style={styles.name}>{m.fullName}</Text>
                  <Text style={styles.sub}>{m.memberCode} • {m.email}</Text>
                  <Text style={styles.sub}>Phone: {m.phone} | WA: {m.whatsappNumber || m.phone}</Text>
                </View>
                <StatusBadge status={m.status} />
              </View>
              <Text style={styles.meta}>
                Joined: {new Date(m.registrationDate).toLocaleDateString()} • Consent: {m.whatsappConsent ? 'Yes' : 'No'}
              </Text>
              {m.address ? <Text style={styles.meta}>Address: {m.address}</Text> : null}
              <View style={{ marginTop: 12 }}>
                <ImageUploadField
                  label="Member Photo"
                  imageUrl={m.profilePicture}
                  uploadEndpoint={`/admin/members/${memberId}/avatar`}
                  deleteEndpoint={`/admin/members/${memberId}/avatar`}
                  fallbackInitials={String(m.fullName || 'M').slice(0, 2).toUpperCase()}
                  onUpdated={() => load()}
                />
              </View>
              <AppButton
                title="Inspect Digital Wallet & Card"
                variant="secondary"
                compact
                icon="wallet-outline"
                onPress={openMemberWallet}
                style={{ marginTop: 12 }}
              />
            </AppCard>

            <AppCard>
              <Text style={styles.title}>Financial Summary</Text>
              <View style={styles.statsRow}>
                <View style={styles.box}>
                  <Text style={styles.lbl}>Total Fee</Text>
                  <Text style={styles.val}>{cur} {detail.paymentSummary.totalFee.toLocaleString()}</Text>
                </View>
                <View style={styles.box}>
                  <Text style={styles.lbl}>Paid</Text>
                  <Text style={[styles.val, { color: COLORS.primaryBright }]}>
                    {cur} {detail.paymentSummary.totalPaid.toLocaleString()}
                  </Text>
                </View>
                <View style={styles.box}>
                  <Text style={styles.lbl}>Remaining</Text>
                  <Text style={[styles.val, { color: COLORS.warning }]}>
                    {cur} {detail.paymentSummary.remainingBalance.toLocaleString()}
                  </Text>
                </View>
              </View>
            </AppCard>

            <AppCard>
              <Text style={styles.title}>Membership History ({detail.memberships.length})</Text>
              {cm && (cm.status === 'active' || cm.status === 'frozen') ? (
                <View style={{ marginBottom: 12, gap: 8 }}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.sub}>
                      Current: {cm.packageName} ({cm.remainingDays ?? 0} paid days)
                    </Text>
                    <StatusBadge status={cm.status} />
                  </View>
                  {cm.status === 'active' && (cm.remainingDays ?? 0) > 0 ? (
                    <AppButton
                      title="Freeze Current Membership"
                      variant="secondary"
                      compact
                      icon="snow-outline"
                      onPress={() => setFreezeAction('freeze')}
                    />
                  ) : cm.status === 'frozen' ? (
                    <AppButton
                      title="Unfreeze Current Membership"
                      compact
                      icon="play-outline"
                      onPress={() => setFreezeAction('unfreeze')}
                    />
                  ) : null}
                </View>
              ) : null}
              {detail.memberships.map((rec: any) => (
                <View key={rec._id} style={styles.itemRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.itemTitle}>{rec.packageName}</Text>
                    {rec.status === 'frozen' ? (
                      <Text style={[styles.sub, { color: COLORS.info }]}>
                        Frozen • {rec.remainingDays ?? rec.frozenRemainingDays ?? 0} paid day(s) preserved
                      </Text>
                    ) : (
                      <Text style={styles.sub}>
                        {new Date(rec.startDate).toLocaleDateString()} → {new Date(rec.expiryDate).toLocaleDateString()}
                      </Text>
                    )}
                    {Array.isArray(rec.freezeHistory) && rec.freezeHistory.length > 0 ? (
                      <Text style={styles.meta}>
                        Freeze events: {rec.freezeHistory.length} (last:{' '}
                        {rec.freezeHistory[rec.freezeHistory.length - 1].action.toUpperCase()} on{' '}
                        {new Date(
                          rec.freezeHistory[rec.freezeHistory.length - 1].timestamp
                        ).toLocaleDateString()}
                        )
                      </Text>
                    ) : null}
                  </View>
                  <StatusBadge status={rec.status} />
                </View>
              ))}
            </AppCard>

            <AppCard>
              <Text style={styles.title}>Attendance ({detail.attendanceSummary.totalAttendance} Total Days)</Text>
              {detail.attendanceSummary.recentAttendance.slice(0, 8).map((a: any) => (
                <View key={a._id} style={styles.itemRow}>
                  <Text style={styles.itemTitle}>{a.dateKey}</Text>
                  <StatusBadge status={a.status} />
                </View>
              ))}
            </AppCard>

            <AppCard>
              <Text style={styles.title}>Assigned Plans</Text>
              <Text style={styles.sub}>
                Workouts: {(m.assignedWorkoutPlans || []).map((w: any) => w.title).join(', ') || 'None'}
              </Text>
              <Text style={[styles.sub, { marginTop: 4 }]}>
                Diets: {(m.assignedDietPlans || []).map((d: any) => d.title).join(', ') || 'None'}
              </Text>
            </AppCard>
          </>
        )}
      </ScrollView>

      <ConfirmModal
        visible={Boolean(freezeAction)}
        title={freezeAction === 'freeze' ? 'Freeze Membership?' : 'Unfreeze Membership?'}
        message={
          freezeAction === 'freeze'
            ? `Freeze ${m?.fullName}'s membership indefinitely and preserve ${cm?.remainingDays ?? 0} remaining paid day(s)? Attendance will be blocked until unfrozen.`
            : `Resume ${m?.fullName}'s membership as ACTIVE with ${cm?.remainingDays ?? 0} preserved paid day(s)?`
        }
        confirmLabel={freezeAction === 'freeze' ? 'Freeze' : 'Unfreeze'}
        loading={togglingFreeze}
        onConfirm={confirmFreezeAction}
        onCancel={() => setFreezeAction(null)}
      />

      <Modal
        visible={walletModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setWalletModalOpen(false)}
      >
        <View style={styles.walletOverlay}>
          <View style={styles.walletSheet}>
            <Text style={styles.title}>Member Digital Wallet & Card</Text>
            {loadingWallet || !walletData ? (
              <SkeletonLoader count={2} />
            ) : (
              <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 12 }}>
                <MembershipCard wallet={walletData} compact />
                <Text style={styles.sub}>
                  Paid: {cur} {walletData.paymentSummary.totalPaid.toLocaleString()} • Outstanding:{' '}
                  {cur} {walletData.paymentSummary.remainingBalance.toLocaleString()}
                </Text>
                <Text style={styles.meta}>
                  Freeze events: {walletData.freezeHistory.length} • Payment entries:{' '}
                  {walletData.payments.length}
                </Text>
              </ScrollView>
            )}
            <AppButton
              title="Close"
              variant="secondary"
              onPress={() => setWalletModalOpen(false)}
              style={{ marginTop: 10 }}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  name: { color: COLORS.text, fontSize: 20, fontWeight: '900' },
  sub: { color: COLORS.textSecondary, fontSize: 13, marginTop: 2 },
  meta: { color: COLORS.textMuted, fontSize: 12, marginTop: 8 },
  title: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginBottom: 10 },
  statsRow: { flexDirection: 'row', gap: 10 },
  box: {
    flex: 1,
    backgroundColor: COLORS.surfaceElevated,
    padding: 10,
    borderRadius: 10,
  },
  lbl: { color: COLORS.textMuted, fontSize: 11 },
  val: { color: COLORS.text, fontSize: 15, fontWeight: '800', marginTop: 3 },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  itemTitle: { color: COLORS.text, fontWeight: '700', fontSize: 14 },
  walletOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  walletSheet: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    maxHeight: '85%',
  },
});

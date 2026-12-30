import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Modal,
  Linking,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import * as Print from 'expo-print';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

export const UserMembershipPaymentsScreen: React.FC = () => {
  const { publicConfig } = useAuth();
  const route = useRoute<any>();
  const cur = publicConfig.currencySymbol || 'Rs.';

  const [tab, setTab] = useState<'membership' | 'payments'>('membership');

  useEffect(() => {
    if (route.params?.tab === 'payments' || route.params?.tab === 'membership') {
      setTab(route.params.tab);
    }
  }, [route.params?.tab]);
  const [memData, setMemData] = useState<any>(null);
  const [payData, setPayData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Renewal Request Modal
  const [renewModal, setRenewModal] = useState(false);
  const [selPkgId, setSelPkgId] = useState('');
  const [renewNote, setRenewNote] = useState('');

  // Payment Confirmation Request Modal
  const [confirmPayModal, setConfirmPayModal] = useState(false);
  const [selPayId, setSelPayId] = useState('');
  const [claimAmount, setClaimAmount] = useState('');
  const [claimRef, setClaimRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [mRes, pRes] = await Promise.all([
        api.get('/member/membership'),
        api.get('/member/payments'),
      ]);
      setMemData(mRes.data.data);
      setPayData(pRes.data.data);
      if (mRes.data.data.availablePackages?.[0]?._id) {
        setSelPkgId((prev) => prev || mRes.data.data.availablePackages[0]._id);
      }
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

  const submitRenewalRequest = async () => {
    if (!selPkgId) return Alert.alert('Select Package', 'Choose a membership package.');
    setSubmitting(true);
    try {
      await api.post('/member/membership/renewal-request', {
        packageId: selPkgId,
        paymentMethodNote: 'cash',
        referenceNote: renewNote,
      });
      setRenewModal(false);
      setRenewNote('');
      Alert.alert('Request Sent', 'Your renewal request has been sent to Admin for approval.');
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const submitPaymentConfirmation = async () => {
    if (!selPayId || !claimAmount || !claimRef.trim()) {
      return Alert.alert('Required', 'Enter amount and transaction/receipt reference.');
    }
    setSubmitting(true);
    try {
      await api.post('/member/payments/confirmation-request', {
        paymentId: selPayId,
        amountClaimed: Number(claimAmount),
        paymentMethodNote: 'bank_transfer',
        referenceNote: claimRef.trim(),
      });
      setConfirmPayModal(false);
      setClaimRef('');
      Alert.alert(
        'Submitted for Verification',
        'Admin will verify your payment before your balance status updates to Paid.'
      );
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const printReceipt = async (p: any) => {
    const html = `<html><body style="font-family:Arial;padding:24px;">
      <h2>${publicConfig.gymName} - Payment Receipt</h2>
      <p><strong>Receipt #:</strong> ${p.receiptNumber}</p>
      <p><strong>Total:</strong> ${cur} ${p.totalAmount}</p>
      <p><strong>Paid:</strong> ${cur} ${p.paidAmount}</p>
      <p><strong>Remaining:</strong> ${cur} ${p.remainingAmount}</p>
      <p><strong>Status:</strong> ${p.status.toUpperCase()}</p>
      <p><strong>Date:</strong> ${new Date(p.paymentDate).toLocaleString()}</p>
    </body></html>`;
    try {
      await Print.printAsync({ html });
    } catch {
      // User dismissed print dialog
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Membership & Payments" />

      <View style={styles.tabRow}>
        <TouchableOpacity
          onPress={() => setTab('membership')}
          style={[styles.tabBtn, tab === 'membership' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'membership' && styles.tabTextActive]}>
            My Membership
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('payments')}
          style={[styles.tabBtn, tab === 'payments' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'payments' && styles.tabTextActive]}>
            My Payments
          </Text>
        </TouchableOpacity>
      </View>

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
        ) : tab === 'membership' ? (
          <>
            <AppCard highlight>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Current Plan</Text>
                <StatusBadge status={memData?.currentMembership?.status || 'none'} />
              </View>
              {memData?.currentMembership ? (
                <>
                  <Text style={styles.pkgTitle}>{memData.currentMembership.packageName}</Text>
                  {memData.currentMembership.status === 'frozen' ? (
                    <>
                      <Text style={[styles.sub, { color: COLORS.info, fontWeight: '800' }]}>
                        FROZEN • {memData.currentMembership.remainingDays} Paid Day(s) Preserved
                      </Text>
                      <Text style={styles.sub}>
                        Frozen since{' '}
                        {memData.currentMembership.frozenAt
                          ? new Date(memData.currentMembership.frozenAt).toLocaleDateString()
                          : '-'}
                        . Countdown resumes only when Admin unfreezes your membership.
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text style={styles.sub}>
                        Price: {cur} {memData.currentMembership.price} • Remaining:{' '}
                        {memData.currentMembership.remainingDays} Days
                      </Text>
                      <Text style={styles.sub}>
                        {new Date(memData.currentMembership.startDate).toLocaleDateString()} →{' '}
                        {new Date(memData.currentMembership.expiryDate).toLocaleDateString()}
                      </Text>
                    </>
                  )}
                </>
              ) : (
                <Text style={styles.sub}>No active membership assigned yet.</Text>
              )}

              <View style={styles.btnRow}>
                <AppButton
                  title="Request Renewal"
                  compact
                  onPress={() => setRenewModal(true)}
                  style={{ flex: 1 }}
                />
                <AppButton
                  title="Contact Gym"
                  variant="whatsapp"
                  compact
                  icon="logo-whatsapp"
                  onPress={() => {
                    const num = (memData?.gymContact?.whatsappNumber || '').replace(/[^\d]/g, '');
                    if (num) Linking.openURL(`https://wa.me/${num}`);
                  }}
                  style={{ flex: 1 }}
                />
              </View>
            </AppCard>

            <Text style={styles.secTitle}>Available Packages</Text>
            {(memData?.availablePackages || []).map((p: any) => (
              <AppCard key={p._id}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>{p.name}</Text>
                  <Text style={styles.price}>{cur} {p.price.toLocaleString()}</Text>
                </View>
                <Text style={styles.sub}>{p.durationDays} Days • {p.description}</Text>
              </AppCard>
            ))}

            <Text style={styles.secTitle}>Membership History</Text>
            {(memData?.history || []).map((h: any) => (
              <AppCard key={h._id}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.cardTitle}>{h.packageName}</Text>
                    <Text style={styles.sub}>
                      {h.status === 'frozen'
                        ? `Frozen • ${h.remainingDays ?? 0} paid day(s) preserved`
                        : `${new Date(h.startDate).toLocaleDateString()} → ${new Date(h.expiryDate).toLocaleDateString()}`}
                    </Text>
                    {Array.isArray(h.freezeHistory) && h.freezeHistory.length > 0 ? (
                      <Text style={styles.sub}>
                        Freeze events: {h.freezeHistory.length} (last:{' '}
                        {String(h.freezeHistory[h.freezeHistory.length - 1].action || '').toUpperCase()} on{' '}
                        {new Date(
                          h.freezeHistory[h.freezeHistory.length - 1].timestamp
                        ).toLocaleDateString()}
                        )
                      </Text>
                    ) : null}
                  </View>
                  <StatusBadge status={h.status} />
                </View>
              </AppCard>
            ))}
          </>
        ) : (
          <>
            <AppCard highlight>
              <View style={styles.rowBetween}>
                <Text style={styles.cardTitle}>Fee Summary</Text>
                <StatusBadge status={payData?.summary?.paymentStatus || 'paid'} />
              </View>
              <View style={styles.sumRow}>
                <View style={styles.sumBox}>
                  <Text style={styles.sumLbl}>Total Fee</Text>
                  <Text style={styles.sumVal}>{cur} {payData?.summary?.totalFee?.toLocaleString() || 0}</Text>
                </View>
                <View style={styles.sumBox}>
                  <Text style={styles.sumLbl}>Paid</Text>
                  <Text style={[styles.sumVal, { color: COLORS.primaryBright }]}>
                    {cur} {payData?.summary?.totalPaid?.toLocaleString() || 0}
                  </Text>
                </View>
                <View style={styles.sumBox}>
                  <Text style={styles.sumLbl}>Remaining</Text>
                  <Text style={[styles.sumVal, { color: COLORS.warning }]}>
                    {cur} {payData?.summary?.remainingBalance?.toLocaleString() || 0}
                  </Text>
                </View>
              </View>
            </AppCard>

            {(payData?.payments || []).map((p: any) => (
              <AppCard key={p._id}>
                <View style={styles.rowBetween}>
                  <View>
                    <Text style={styles.cardTitle}>{p.receiptNumber}</Text>
                    <Text style={styles.sub}>
                      {new Date(p.paymentDate).toLocaleDateString()} • {p.method.replace('_', ' ').toUpperCase()}
                    </Text>
                  </View>
                  <StatusBadge status={p.status} />
                </View>
                <Text style={styles.sub}>
                  Paid: {cur} {p.paidAmount} / {cur} {p.totalAmount} (Remaining: {cur} {p.remainingAmount})
                </Text>
                <View style={styles.btnRow}>
                  <AppButton
                    title="Receipt"
                    variant="secondary"
                    compact
                    icon="print-outline"
                    onPress={() => printReceipt(p)}
                    style={{ flex: 1 }}
                  />
                  {p.remainingAmount > 0 ? (
                    <AppButton
                      title="Submit Confirmation"
                      variant="ghost"
                      compact
                      onPress={() => {
                        setSelPayId(p._id);
                        setClaimAmount(String(p.remainingAmount));
                        setConfirmPayModal(true);
                      }}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
              </AppCard>
            ))}
          </>
        )}
      </ScrollView>

      {/* Renewal Request Modal */}
      <Modal visible={renewModal} animationType="slide" onRequestClose={() => setRenewModal(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader title="Request Membership Renewal" onBackPress={() => setRenewModal(false)} />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg }}>
            <Text style={styles.secTitle}>Select Package</Text>
            {(memData?.availablePackages || []).map((p: any) => (
              <TouchableOpacity
                key={p._id}
                onPress={() => setSelPkgId(p._id)}
                style={[styles.pkgOption, selPkgId === p._id && styles.pkgOptionActive]}
              >
                <Text style={styles.cardTitle}>{p.name}</Text>
                <Text style={styles.price}>{cur} {p.price}</Text>
              </TouchableOpacity>
            ))}
            <AppInput
              label="Note for Admin (optional)"
              value={renewNote}
              onChangeText={setRenewNote}
              placeholder="Will pay at reception / bank ref..."
            />
            <AppButton title="Send Renewal Request" onPress={submitRenewalRequest} loading={submitting} />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Payment Confirmation Request Modal */}
      <Modal
        visible={confirmPayModal}
        animationType="slide"
        onRequestClose={() => setConfirmPayModal(false)}
      >
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title="Submit Payment Confirmation"
            onBackPress={() => setConfirmPayModal(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg }}>
            <Text style={styles.notice}>
              Submitting a confirmation request notifies Gym Admin to verify your payment. Your status remains pending until Admin confirms.
            </Text>
            <AppInput
              label={`Amount Paid (${cur})`}
              value={claimAmount}
              onChangeText={setClaimAmount}
              keyboardType="numeric"
            />
            <AppInput
              label="Bank Transfer / Receipt Reference *"
              value={claimRef}
              onChangeText={setClaimRef}
              placeholder="e.g., IBFT Ref #123456"
            />
            <AppButton
              title="Submit for Admin Verification"
              onPress={submitPaymentConfirmation}
              loading={submitting}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  tabRow: { flexDirection: 'row', padding: SPACING.lg, paddingBottom: 0, gap: 8 },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  tabText: { color: COLORS.textSecondary, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: COLORS.primaryBright },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800' },
  pkgTitle: { color: COLORS.primaryBright, fontSize: 19, fontWeight: '900', marginTop: 8 },
  price: { color: COLORS.primaryBright, fontSize: 16, fontWeight: '900' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 4 },
  secTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800', marginTop: 6 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  sumRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  sumBox: { flex: 1, backgroundColor: COLORS.surfaceElevated, padding: 10, borderRadius: 10 },
  sumLbl: { color: COLORS.textMuted, fontSize: 11 },
  sumVal: { color: COLORS.text, fontSize: 14, fontWeight: '800', marginTop: 2 },
  pkgOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10,
  },
  pkgOptionActive: { borderColor: COLORS.primary, backgroundColor: COLORS.primaryDim },
  notice: {
    color: COLORS.warning,
    backgroundColor: COLORS.warningBg,
    padding: 12,
    borderRadius: RADIUS.md,
    fontSize: 12,
    marginBottom: 14,
    lineHeight: 18,
  },
});

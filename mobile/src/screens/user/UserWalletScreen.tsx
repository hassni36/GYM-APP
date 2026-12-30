import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  RefreshControl,
  Modal,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { MembershipCard } from '../../components/MembershipCard';
import { QrCodeMatrix } from '../../components/QrCodeMatrix';
import { AppButton } from '../../components/AppButton';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';
import { QrCredentialData, WalletData } from '../../types';

export const UserWalletScreen: React.FC = () => {
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [qr, setQr] = useState<QrCredentialData | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingQr, setRefreshingQr] = useState(false);
  const [qrExpanded, setQrExpanded] = useState(false);
  const [error, setError] = useState('');

  const loadAll = useCallback(async () => {
    try {
      setError('');
      const [wRes, qRes] = await Promise.all([
        api.get('/member/wallet'),
        api.get('/member/qr'),
      ]);
      setWallet(wRes.data.data);
      const cred: QrCredentialData = qRes.data.data;
      setQr(cred);
      const expMs = new Date(cred.expiresAt).getTime();
      setSecondsLeft(Math.max(0, Math.ceil((expMs - Date.now()) / 1000)));
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const refreshQr = useCallback(async (manual = true) => {
    setRefreshingQr(true);
    try {
      const endpoint = manual ? '/member/qr/refresh' : '/member/qr';
      const qRes = manual ? await api.post(endpoint, {}) : await api.get(endpoint);
      const cred: QrCredentialData = qRes.data.data;
      setQr(cred);
      const expMs = new Date(cred.expiresAt).getTime();
      setSecondsLeft(Math.max(0, Math.ceil((expMs - Date.now()) / 1000)));
    } catch (err) {
      if (manual) Alert.alert('QR Error', extractApiError(err));
    } finally {
      setRefreshingQr(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Countdown + automatic QR rotation on expiry
  useEffect(() => {
    if (!qr?.expiresAt) return undefined;
    const timer = setInterval(() => {
      const left = Math.max(
        0,
        Math.ceil((new Date(qr.expiresAt).getTime() - Date.now()) / 1000)
      );
      setSecondsLeft(left);
      if (left <= 0 && !refreshingQr) {
        refreshQr(false);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [qr?.expiresAt, refreshingQr, refreshQr]);

  const cur = wallet?.gym?.currencySymbol || 'Rs.';

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Digital Gym Wallet"
        subtitle="Membership Pass, Smart QR & Payment Ledger"
        rightAction={
          <TouchableOpacity
            onPress={() => refreshQr(true)}
            disabled={refreshingQr || loading}
            style={styles.qrRefreshHeaderBtn}
          >
            <Ionicons name="qr-code-outline" size={18} color={COLORS.primaryBright} />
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
              loadAll();
            }}
            tintColor={COLORS.primary}
          />
        }
      >
        {loading ? (
          <SkeletonLoader count={4} />
        ) : error || !wallet ? (
          <AppCard>
            <Text style={styles.errorTitle}>Could not load Digital Wallet</Text>
            <Text style={styles.sub}>{error || 'Unknown error'}</Text>
            <AppButton title="Retry" onPress={loadAll} style={{ marginTop: 12 }} />
          </AppCard>
        ) : (
          <>
            <MembershipCard
              wallet={wallet}
              qr={qr}
              secondsLeft={secondsLeft}
              refreshingQr={refreshingQr}
              onRefreshQr={() => refreshQr(true)}
              onExpandQr={() => setQrExpanded(true)}
            />

            <Text style={styles.qrHint}>
              Tap the QR code on your card to enlarge for gate check-in. QR passes rotate automatically for security.
            </Text>

            {wallet.hasPendingRenewal ? (
              <AppCard style={styles.pendingCard}>
                <Text style={styles.pendingTitle}>Pending Renewal Request</Text>
                <Text style={styles.sub}>
                  You have an open membership renewal request awaiting Admin approval.
                </Text>
              </AppCard>
            ) : null}

            {/* Payment Hub Totals (Informational only) */}
            <AppCard>
              <View style={styles.rowBetween}>
                <Text style={styles.sectionTitle}>Payment Summary</Text>
                <StatusBadge status={wallet.paymentSummary.paymentStatus} />
              </View>
              <View style={styles.summaryRow}>
                <View style={styles.summaryBox}>
                  <Text style={styles.lbl}>Total Billed</Text>
                  <Text style={styles.val}>
                    {cur} {wallet.paymentSummary.totalFee}
                  </Text>
                </View>
                <View style={styles.summaryBox}>
                  <Text style={styles.lbl}>Total Paid</Text>
                  <Text style={[styles.val, { color: COLORS.primaryBright }]}>
                    {cur} {wallet.paymentSummary.totalPaid}
                  </Text>
                </View>
                <View style={styles.summaryBox}>
                  <Text style={styles.lbl}>Outstanding</Text>
                  <Text
                    style={[
                      styles.val,
                      {
                        color:
                          wallet.paymentSummary.remainingBalance > 0
                            ? COLORS.warning
                            : COLORS.textSecondary,
                      },
                    ]}
                  >
                    {cur} {wallet.paymentSummary.remainingBalance}
                  </Text>
                </View>
              </View>
            </AppCard>

            {/* Freeze History */}
            <AppCard>
              <Text style={styles.sectionTitle}>
                Membership Freeze History ({wallet.freezeHistory.length})
              </Text>
              {wallet.freezeHistory.length === 0 ? (
                <Text style={styles.sub}>No membership freeze events recorded.</Text>
              ) : (
                wallet.freezeHistory.map((fh, idx) => (
                  <View key={`${fh.membershipId}_${idx}`} style={styles.listRow}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.itemTitle}>{fh.packageName}</Text>
                      <StatusBadge
                        status={fh.unfrozenAt ? 'active' : 'frozen'}
                        label={fh.unfrozenAt ? 'UNFROZEN' : 'FROZEN'}
                      />
                    </View>
                    <Text style={styles.sub}>
                      Frozen: {fh.frozenAt ? new Date(fh.frozenAt).toLocaleString() : 'N/A'}
                      {fh.frozenByName ? ` • By ${fh.frozenByName}` : ''}
                    </Text>
                    {fh.unfrozenAt ? (
                      <Text style={styles.sub}>
                        Unfrozen: {new Date(fh.unfrozenAt).toLocaleString()}
                        {fh.unfrozenByName ? ` • By ${fh.unfrozenByName}` : ''}
                      </Text>
                    ) : null}
                    <Text style={styles.meta}>
                      Preserved Days: {fh.preservedDays}
                      {fh.reason ? ` • Reason: ${fh.reason}` : ''}
                    </Text>
                  </View>
                ))
              )}
            </AppCard>

            {/* Complete Payment History */}
            <AppCard>
              <Text style={styles.sectionTitle}>
                Payment History ({wallet.payments.length})
              </Text>
              {wallet.payments.length === 0 ? (
                <Text style={styles.sub}>No payment records found yet.</Text>
              ) : (
                wallet.payments.map((p) => (
                  <View key={p._id} style={styles.listRow}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.itemTitle}>
                          {p.membershipPackageName || 'Membership'}
                        </Text>
                        <Text style={styles.sub}>
                          Ref: {p.transactionReference || p.receiptNumber || 'N/A'} •{' '}
                          {String(p.paymentMethod || 'cash').replace(/_/g, ' ').toUpperCase()}
                        </Text>
                        <Text style={styles.meta}>
                          {new Date(p.paymentDate).toLocaleDateString()}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 4 }}>
                        <Text style={styles.paidAmt}>
                          {cur} {p.paidAmount} / {p.amount}
                        </Text>
                        <StatusBadge status={p.status} />
                      </View>
                    </View>
                  </View>
                ))
              )}
            </AppCard>
          </>
        )}
      </ScrollView>

      {/* Enlarged Full-Screen Smart QR Pass Modal */}
      <Modal
        visible={qrExpanded}
        transparent
        animationType="fade"
        onRequestClose={() => setQrExpanded(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalBrand}>{wallet?.card.brandName || 'FITNESS FREAK'}</Text>
            <Text style={styles.modalMember}>{wallet?.member.fullName}</Text>
            <Text style={styles.modalCode}>{wallet?.member.memberCode}</Text>

            {qr?.token ? (
              <View style={{ marginVertical: 16 }}>
                <QrCodeMatrix value={qr.token} size={232} />
              </View>
            ) : null}

            {wallet ? <StatusBadge status={wallet.walletStatus} /> : null}
            <Text style={styles.modalTimer}>
              {secondsLeft > 0
                ? `Valid for ${secondsLeft}s • Single-use signed token`
                : 'Generating fresh QR token...'}
            </Text>

            <View style={styles.modalBtnRow}>
              <AppButton
                title="Refresh QR"
                variant="secondary"
                compact
                loading={refreshingQr}
                onPress={() => refreshQr(true)}
                style={{ flex: 1 }}
              />
              <AppButton
                title="Close"
                compact
                onPress={() => setQrExpanded(false)}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  qrRefreshHeaderBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrHint: {
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: -4,
  },
  pendingCard: {
    borderColor: COLORS.warning,
    backgroundColor: '#1E170A',
  },
  pendingTitle: { color: COLORS.warning, fontSize: 14, fontWeight: '800' },
  errorTitle: { color: COLORS.danger, fontSize: 15, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginBottom: 8 },
  summaryRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  summaryBox: {
    flex: 1,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    padding: 10,
  },
  lbl: { color: COLORS.textMuted, fontSize: 11 },
  val: { color: COLORS.text, fontSize: 15, fontWeight: '900', marginTop: 4 },
  listRow: {
    paddingTop: 10,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 3,
  },
  itemTitle: { color: COLORS.text, fontSize: 14, fontWeight: '800' },
  sub: { color: COLORS.textSecondary, fontSize: 12 },
  meta: { color: COLORS.textMuted, fontSize: 11 },
  paidAmt: { color: COLORS.primaryBright, fontSize: 14, fontWeight: '800' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    padding: 22,
    alignItems: 'center',
  },
  modalBrand: {
    color: COLORS.primaryBright,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.4,
  },
  modalMember: { color: COLORS.text, fontSize: 20, fontWeight: '900', marginTop: 4 },
  modalCode: { color: COLORS.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 2 },
  modalTimer: { color: COLORS.textSecondary, fontSize: 12, marginTop: 10, textAlign: 'center' },
  modalBtnRow: { flexDirection: 'row', gap: 10, width: '100%', marginTop: 16 },
});

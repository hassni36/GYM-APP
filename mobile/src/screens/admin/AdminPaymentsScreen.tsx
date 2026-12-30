import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Modal,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Print from 'expo-print';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { MemberItem, PaymentRecord } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

export const AdminPaymentsScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const { publicConfig } = useAuth();
  const cur = publicConfig.currencySymbol || 'Rs.';

  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [summary, setSummary] = useState({ dailyCollection: 0, monthlyRevenue: 0, totalPending: 0 });
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Add/Edit Modal
  const [modalVisible, setModalVisible] = useState(false);
  const [editing, setEditing] = useState<PaymentRecord | null>(null);
  const [memberId, setMemberId] = useState('');
  const [totalAmount, setTotalAmount] = useState('5000');
  const [paidAmount, setPaidAmount] = useState('5000');
  const [method, setMethod] = useState<'cash' | 'bank_transfer' | 'other'>('cash');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [pRes, mRes] = await Promise.all([
        api.get('/admin/payments', { params: { status: filter } }),
        api.get('/admin/members?limit=150'),
      ]);
      setPayments(pRes.data.data.payments || []);
      setSummary(pRes.data.data.summary || { dailyCollection: 0, monthlyRevenue: 0, totalPending: 0 });
      setMembers(mRes.data.data.members || []);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSave = async () => {
    setSaving(true);
    try {
      if (editing) {
        await api.put(`/admin/payments/${editing._id}`, {
          totalAmount: Number(totalAmount),
          paidAmount: Number(paidAmount),
          method,
          notes,
          reason: reason || 'Admin adjustment',
        });
      } else {
        if (!memberId) return Alert.alert('Member Required', 'Select a member.');
        await api.post('/admin/payments', {
          memberId,
          totalAmount: Number(totalAmount),
          paidAmount: Number(paidAmount),
          method,
          notes,
        });
      }
      setModalVisible(false);
      await load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const printReceipt = async (p: PaymentRecord) => {
    const html = `
      <html><body style="font-family: Arial; padding: 24px;">
        <h2>${publicConfig.gymName} - Payment Receipt</h2>
        <p><strong>Receipt #:</strong> ${p.receiptNumber}</p>
        <p><strong>Member:</strong> ${p.member?.fullName} (${p.member?.memberCode})</p>
        <p><strong>Method:</strong> ${p.method.toUpperCase()}</p>
        <p><strong>Total Fee:</strong> ${cur} ${p.totalAmount}</p>
        <p><strong>Amount Paid:</strong> ${cur} ${p.paidAmount}</p>
        <p><strong>Remaining Balance:</strong> ${cur} ${p.remainingAmount}</p>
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
      <ScreenHeader
        title="Fee & Payment Ledger"
        onMenuPress={onOpenMenu}
        rightAction={
          <AppButton
            title="+ Record"
            compact
            onPress={() => {
              setEditing(null);
              setMemberId(members[0]?._id || '');
              setTotalAmount('5000');
              setPaidAmount('5000');
              setMethod('cash');
              setNotes('');
              setModalVisible(true);
            }}
          />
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
        {/* Summary Cards */}
        <View style={styles.summaryRow}>
          <AppCard style={styles.sumCard}>
            <Text style={styles.sumLbl}>Today</Text>
            <Text style={styles.sumVal}>{cur} {summary.dailyCollection.toLocaleString()}</Text>
          </AppCard>
          <AppCard style={styles.sumCard}>
            <Text style={styles.sumLbl}>This Month</Text>
            <Text style={[styles.sumVal, { color: COLORS.primaryBright }]}>
              {cur} {summary.monthlyRevenue.toLocaleString()}
            </Text>
          </AppCard>
          <AppCard style={styles.sumCard}>
            <Text style={styles.sumLbl}>Pending</Text>
            <Text style={[styles.sumVal, { color: COLORS.warning }]}>
              {cur} {summary.totalPending.toLocaleString()}
            </Text>
          </AppCard>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {['all', 'paid', 'partially_paid', 'unpaid', 'overdue'].map((st) => (
            <TouchableOpacity
              key={st}
              onPress={() => setFilter(st)}
              style={[styles.chip, filter === st && styles.chipActive]}
            >
              <Text style={[styles.chipText, filter === st && styles.chipTextActive]}>
                {st.replace('_', ' ').toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        {loading ? (
          <SkeletonLoader count={4} />
        ) : (
          payments.map((p) => (
            <AppCard key={p._id}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.title}>{p.member?.fullName}</Text>
                  <Text style={styles.sub}>
                    {p.member?.memberCode} • {p.receiptNumber} • {p.method.replace('_', ' ').toUpperCase()}
                  </Text>
                </View>
                <StatusBadge status={p.status} />
              </View>

              <View style={styles.amounts}>
                <Text style={styles.sub}>Total: {cur} {p.totalAmount.toLocaleString()}</Text>
                <Text style={[styles.sub, { color: COLORS.primaryBright }]}>
                  Paid: {cur} {p.paidAmount.toLocaleString()}
                </Text>
                <Text style={[styles.sub, { color: COLORS.warning }]}>
                  Due: {cur} {p.remainingAmount.toLocaleString()}
                </Text>
              </View>

              {p.auditHistory && p.auditHistory.length > 0 ? (
                <Text style={styles.auditNote}>
                  Audit edits: {p.auditHistory.length} (last: {p.auditHistory[p.auditHistory.length - 1].reason})
                </Text>
              ) : null}

              <View style={styles.btnRow}>
                <AppButton
                  title="Edit / Collect"
                  variant="secondary"
                  compact
                  onPress={() => {
                    setEditing(p);
                    setTotalAmount(String(p.totalAmount));
                    setPaidAmount(String(p.paidAmount));
                    setMethod(p.method);
                    setNotes(p.notes || '');
                    setReason('');
                    setModalVisible(true);
                  }}
                  style={{ flex: 1 }}
                />
                <AppButton
                  title="Receipt"
                  variant="ghost"
                  compact
                  icon="print-outline"
                  onPress={() => printReceipt(p)}
                  style={{ flex: 1 }}
                />
              </View>
            </AppCard>
          ))
        )}
      </ScrollView>

      <Modal visible={modalVisible} animationType="slide" onRequestClose={() => setModalVisible(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={editing ? `Edit ${editing.receiptNumber}` : 'Record Payment'}
            onBackPress={() => setModalVisible(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg }}>
            {!editing ? (
              <>
                <Text style={styles.lbl}>SELECT MEMBER</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
                  {members.map((m) => (
                    <TouchableOpacity
                      key={m._id}
                      onPress={() => setMemberId(m._id)}
                      style={[styles.chip, memberId === m._id && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, memberId === m._id && styles.chipTextActive]}>
                        {m.fullName} ({m.memberCode})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </>
            ) : null}

            <AppInput
              label={`Total Fee (${cur})`}
              value={totalAmount}
              onChangeText={setTotalAmount}
              keyboardType="numeric"
            />
            <AppInput
              label={`Paid Amount (${cur})`}
              value={paidAmount}
              onChangeText={setPaidAmount}
              keyboardType="numeric"
            />

            <Text style={styles.lbl}>PAYMENT METHOD</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }}>
              {(['cash', 'bank_transfer', 'other'] as const).map((m) => (
                <TouchableOpacity
                  key={m}
                  onPress={() => setMethod(m)}
                  style={[styles.chip, { flex: 1, alignItems: 'center', marginRight: 0 }, method === m && styles.chipActive]}
                >
                  <Text style={[styles.chipText, method === m && styles.chipTextActive]}>
                    {m.replace('_', ' ').toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {editing ? (
              <AppInput
                label="Audit Reason"
                value={reason}
                onChangeText={setReason}
                placeholder="e.g., Received remaining balance in cash"
              />
            ) : null}
            <AppInput label="Notes" value={notes} onChangeText={setNotes} />
            <AppButton
              title={editing ? 'Update Payment' : 'Save Payment'}
              onPress={handleSave}
              loading={saving}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  summaryRow: { flexDirection: 'row', gap: 8 },
  sumCard: { flex: 1, padding: 12 },
  sumLbl: { color: COLORS.textMuted, fontSize: 11, fontWeight: '600' },
  sumVal: { color: COLORS.text, fontSize: 15, fontWeight: '900', marginTop: 4 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  chipText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  amounts: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  auditNote: { color: COLORS.textMuted, fontSize: 11, marginTop: 6, fontStyle: 'italic' },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  lbl: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 8 },
});

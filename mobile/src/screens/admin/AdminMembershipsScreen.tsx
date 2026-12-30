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
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { MemberItem, MembershipPackage } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { ConfirmModal } from '../../components/ConfirmModal';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

export const AdminMembershipsScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const { publicConfig } = useAuth();
  const cur = publicConfig.currencySymbol || 'Rs.';

  const [tab, setTab] = useState<'packages' | 'records' | 'requests'>('packages');
  const [packages, setPackages] = useState<MembershipPackage[]>([]);
  const [records, setRecords] = useState<any[]>([]);
  const [requests, setRequests] = useState<any[]>([]);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Package Modal
  const [pkgModal, setPkgModal] = useState(false);
  const [editPkg, setEditPkg] = useState<MembershipPackage | null>(null);
  const [pkgName, setPkgName] = useState('');
  const [pkgDays, setPkgDays] = useState('30');
  const [pkgPrice, setPkgPrice] = useState('5000');
  const [pkgDesc, setPkgDesc] = useState('');

  // Assign / Renew Modal
  const [assignModal, setAssignModal] = useState(false);
  const [isRenew, setIsRenew] = useState(false);
  const [selMemberId, setSelMemberId] = useState('');
  const [selPkgId, setSelPkgId] = useState('');
  const [paidAmount, setPaidAmount] = useState('0');
  const [recordFilter, setRecordFilter] = useState<'all' | 'active' | 'frozen' | 'expired'>('all');
  const [freezeModal, setFreezeModal] = useState<{
    record: any;
    mode: 'freeze' | 'unfreeze';
  } | null>(null);
  const [freezeReason, setFreezeReason] = useState('');
  const [historyModalRecord, setHistoryModalRecord] = useState<any | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [deletePkgTarget, setDeletePkgTarget] = useState<MembershipPackage | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [pRes, rRes, qRes, mRes] = await Promise.all([
        api.get('/admin/memberships/packages'),
        api.get('/admin/memberships'),
        api.get('/admin/memberships/requests?status=pending'),
        api.get('/admin/members?limit=150'),
      ]);
      setPackages(pRes.data.data || []);
      setRecords(rRes.data.data || []);
      setRequests(qRes.data.data || []);
      setMembers(mRes.data.data.members || []);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const savePackage = async () => {
    if (!pkgName.trim()) return Alert.alert('Name Required', 'Enter package name.');
    setBusyKey('save_pkg');
    try {
      const payload = {
        name: pkgName.trim(),
        durationDays: Number(pkgDays) || 30,
        price: Number(pkgPrice) || 0,
        description: pkgDesc.trim(),
      };
      if (editPkg) {
        await api.put(`/admin/memberships/packages/${editPkg._id}`, payload);
      } else {
        await api.post('/admin/memberships/packages', payload);
      }
      setPkgModal(false);
      await loadAll();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssignOrRenew = async () => {
    if (!selMemberId || !selPkgId) {
      return Alert.alert('Selection Required', 'Select both a member and a package.');
    }
    setBusyKey('assign');
    try {
      const endpoint = isRenew ? '/admin/memberships/renew' : '/admin/memberships/assign';
      await api.post(endpoint, {
        memberId: selMemberId,
        packageId: selPkgId,
        paidAmount: Number(paidAmount) || 0,
        paymentMethod: 'cash',
      });
      setAssignModal(false);
      await loadAll();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const reviewRequest = async (id: string, decision: 'approved' | 'rejected', amountClaimed?: number) => {
    setBusyKey(`req_${id}`);
    try {
      await api.post(`/admin/memberships/requests/${id}/review`, {
        decision,
        paidAmount: amountClaimed,
      });
      await loadAll();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const confirmDeletePackage = async () => {
    if (!deletePkgTarget) return;
    setBusyKey('delete_pkg');
    try {
      await api.delete(`/admin/memberships/packages/${deletePkgTarget._id}`);
      setDeletePkgTarget(null);
      await loadAll();
    } catch (err) {
      Alert.alert('Delete Failed', extractApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleFreezeToggle = async () => {
    if (!freezeModal) return;
    const { record, mode } = freezeModal;
    setBusyKey(`freeze_${record._id}`);
    try {
      const res = await api.post(`/admin/memberships/${record._id}/${mode}`, {
        reason: freezeReason.trim(),
      });
      const updated = res.data?.data;
      setFreezeModal(null);
      setFreezeReason('');
      await loadAll();
      Alert.alert(
        mode === 'freeze' ? 'Membership Frozen' : 'Membership Unfrozen',
        mode === 'freeze'
          ? `${record.member?.fullName}'s membership is now FROZEN with ${updated?.remainingDays ?? record.remainingDays ?? 0} paid day(s) preserved indefinitely.`
          : `${record.member?.fullName}'s membership is now ACTIVE with ${updated?.remainingDays ?? 0} paid day(s) resumed.`
      );
    } catch (err) {
      Alert.alert('Action Failed', extractApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const filteredRecords = records.filter((r) =>
    recordFilter === 'all' ? true : r.status === recordFilter
  );

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Memberships & Plans"
        subtitle={`${requests.length} pending requests`}
        onMenuPress={onOpenMenu}
        rightAction={
          <AppButton
            title="Assign / Renew"
            compact
            onPress={() => {
              setIsRenew(false);
              setSelMemberId(members[0]?._id || '');
              setSelPkgId(packages[0]?._id || '');
              setPaidAmount(packages[0] ? String(packages[0].price) : '0');
              setAssignModal(true);
            }}
          />
        }
      />

      <View style={styles.tabRow}>
        {[
          { key: 'packages', label: 'Packages' },
          { key: 'records', label: 'Subscriptions' },
          { key: 'requests', label: `Requests (${requests.length})` },
        ].map((t) => (
          <TouchableOpacity
            key={t.key}
            onPress={() => setTab(t.key as any)}
            style={[styles.tabBtn, tab === t.key && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, tab === t.key && styles.tabTextActive]}>{t.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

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
        ) : tab === 'packages' ? (
          <>
            <AppButton
              title="+ Create Custom Package"
              variant="secondary"
              onPress={() => {
                setEditPkg(null);
                setPkgName('');
                setPkgDays('30');
                setPkgPrice('5000');
                setPkgDesc('');
                setPkgModal(true);
              }}
            />
            {packages.map((p) => (
              <AppCard key={p._id}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.cardTitle}>{p.name}</Text>
                    <Text style={styles.sub}>{p.durationDays} Days Duration</Text>
                  </View>
                  <Text style={styles.price}>
                    {cur} {p.price.toLocaleString()}
                  </Text>
                </View>
                {p.description ? <Text style={styles.desc}>{p.description}</Text> : null}
                <View style={styles.btnRow}>
                  <AppButton
                    title="Edit"
                    variant="ghost"
                    compact
                    onPress={() => {
                      setEditPkg(p);
                      setPkgName(p.name);
                      setPkgDays(String(p.durationDays));
                      setPkgPrice(String(p.price));
                      setPkgDesc(p.description || '');
                      setPkgModal(true);
                    }}
                    style={{ flex: 1 }}
                  />
                  <AppButton
                    title="Delete"
                    variant="danger"
                    compact
                    onPress={() => setDeletePkgTarget(p)}
                    style={{ flex: 1 }}
                  />
                </View>
              </AppCard>
            ))}
          </>
        ) : tab === 'records' ? (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 4 }}>
              {[
                { key: 'all', label: `All (${records.length})` },
                { key: 'active', label: `Active (${records.filter((x) => x.status === 'active').length})` },
                { key: 'frozen', label: `Frozen (${records.filter((x) => x.status === 'frozen').length})` },
                { key: 'expired', label: `Expired (${records.filter((x) => x.status === 'expired').length})` },
              ].map((f) => (
                <TouchableOpacity
                  key={f.key}
                  onPress={() => setRecordFilter(f.key as any)}
                  style={[styles.chip, recordFilter === f.key && styles.chipActive]}
                >
                  <Text style={[styles.chipText, recordFilter === f.key && styles.chipTextActive]}>
                    {f.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            {filteredRecords.length === 0 ? (
              <AppCard>
                <Text style={styles.sub}>No subscriptions match this filter.</Text>
              </AppCard>
            ) : (
              filteredRecords.map((r) => {
                const isFrozen = r.status === 'frozen';
                const isActive = r.status === 'active';
                const remDays = Number(r.remainingDays ?? 0);
                const freezeCount = Array.isArray(r.freezeHistory) ? r.freezeHistory.length : 0;

                return (
                  <AppCard key={r._id} highlight={isFrozen}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.cardTitle}>{r.member?.fullName}</Text>
                        <Text style={styles.sub}>
                          {r.member?.memberCode} • {r.packageName}
                        </Text>
                        {isFrozen ? (
                          <>
                            <Text style={[styles.sub, { color: COLORS.info, fontWeight: '700' }]}>
                              Frozen since {r.frozenAt ? new Date(r.frozenAt).toLocaleDateString() : '-'} •{' '}
                              {remDays} paid day(s) preserved
                            </Text>
                            {r.freezeReason ? (
                              <Text style={styles.desc}>Reason: {r.freezeReason}</Text>
                            ) : null}
                          </>
                        ) : (
                          <Text style={styles.sub}>
                            {new Date(r.startDate).toLocaleDateString()} →{' '}
                            {new Date(r.expiryDate).toLocaleDateString()}
                            {isActive ? ` (${remDays}d left)` : ''}
                          </Text>
                        )}
                      </View>
                      <StatusBadge status={r.status} />
                    </View>

                    <View style={styles.btnRow}>
                      {isActive && remDays > 0 ? (
                        <AppButton
                          title="Freeze"
                          variant="secondary"
                          compact
                          icon="snow-outline"
                          onPress={() => {
                            setFreezeReason('');
                            setFreezeModal({ record: r, mode: 'freeze' });
                          }}
                          style={{ flex: 1 }}
                        />
                      ) : isFrozen ? (
                        <AppButton
                          title="Unfreeze Membership"
                          compact
                          icon="play-outline"
                          onPress={() => {
                            setFreezeReason('');
                            setFreezeModal({ record: r, mode: 'unfreeze' });
                          }}
                          style={{ flex: 1 }}
                        />
                      ) : null}

                      <AppButton
                        title="Renew"
                        variant="ghost"
                        compact
                        onPress={() => {
                          setIsRenew(true);
                          setSelMemberId(r.member?._id);
                          setSelPkgId(r.package?._id || packages[0]?._id || '');
                          setPaidAmount(String(r.price));
                          setAssignModal(true);
                        }}
                        style={{ flex: 1 }}
                      />

                      {freezeCount > 0 ? (
                        <AppButton
                          title={`History (${freezeCount})`}
                          variant="ghost"
                          compact
                          onPress={() => setHistoryModalRecord(r)}
                        />
                      ) : null}
                    </View>
                  </AppCard>
                );
              })
            )}
          </>
        ) : requests.length === 0 ? (
          <AppCard>
            <Text style={styles.sub}>No pending renewal or payment confirmation requests.</Text>
          </AppCard>
        ) : (
          requests.map((q) => (
            <AppCard key={q._id}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>
                    {q.member?.fullName} ({q.member?.memberCode})
                  </Text>
                  <Text style={styles.sub}>
                    Type: {q.requestType.replace('_', ' ').toUpperCase()} • {cur} {q.amountClaimed}
                  </Text>
                  {q.requestedPackage ? (
                    <Text style={styles.sub}>Package: {q.requestedPackage.name}</Text>
                  ) : null}
                  {q.referenceNote ? <Text style={styles.desc}>Ref: {q.referenceNote}</Text> : null}
                </View>
                <StatusBadge status={q.status} />
              </View>
              <View style={styles.btnRow}>
                <AppButton
                  title="Approve"
                  compact
                  loading={busyKey === `req_${q._id}`}
                  disabled={Boolean(busyKey)}
                  onPress={() => reviewRequest(q._id, 'approved', q.amountClaimed)}
                  style={{ flex: 1 }}
                />
                <AppButton
                  title="Reject"
                  variant="danger"
                  compact
                  disabled={Boolean(busyKey)}
                  onPress={() => reviewRequest(q._id, 'rejected')}
                  style={{ flex: 1 }}
                />
              </View>
            </AppCard>
          ))
        )}
      </ScrollView>

      {/* Create/Edit Package Modal */}
      <Modal visible={pkgModal} animationType="slide" onRequestClose={() => setPkgModal(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={editPkg ? 'Edit Package' : 'New Package'}
            onBackPress={() => setPkgModal(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg }}>
            <AppInput label="Package Name" value={pkgName} onChangeText={setPkgName} />
            <AppInput
              label="Duration (Days)"
              value={pkgDays}
              onChangeText={setPkgDays}
              keyboardType="number-pad"
            />
            <AppInput
              label={`Price (${cur})`}
              value={pkgPrice}
              onChangeText={setPkgPrice}
              keyboardType="numeric"
            />
            <AppInput label="Description" value={pkgDesc} onChangeText={setPkgDesc} multiline />
            <AppButton
              title="Save Package"
              onPress={savePackage}
              loading={busyKey === 'save_pkg'}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Assign / Renew Modal */}
      <Modal visible={assignModal} animationType="slide" onRequestClose={() => setAssignModal(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={isRenew ? 'Renew Membership' : 'Assign Membership'}
            onBackPress={() => setAssignModal(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg }}>
            <Text style={styles.lbl}>SELECT MEMBER</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
              {members.map((m) => (
                <TouchableOpacity
                  key={m._id}
                  onPress={() => setSelMemberId(m._id)}
                  style={[styles.chip, selMemberId === m._id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, selMemberId === m._id && styles.chipTextActive]}>
                    {m.fullName} ({m.memberCode})
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <Text style={styles.lbl}>SELECT PACKAGE</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
              {packages.map((p) => (
                <TouchableOpacity
                  key={p._id}
                  onPress={() => {
                    setSelPkgId(p._id);
                    setPaidAmount(String(p.price));
                  }}
                  style={[styles.chip, selPkgId === p._id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, selPkgId === p._id && styles.chipTextActive]}>
                    {p.name} ({cur} {p.price})
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <AppInput
              label={`Paid Now (${cur})`}
              value={paidAmount}
              onChangeText={setPaidAmount}
              keyboardType="numeric"
            />
            <AppButton
              title={isRenew ? 'Confirm Renewal' : 'Assign Package'}
              onPress={handleAssignOrRenew}
              loading={busyKey === 'assign'}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <ConfirmModal
        visible={Boolean(deletePkgTarget)}
        title="Delete Membership Package?"
        message={`Delete "${deletePkgTarget?.name}"? Existing member subscription records keep their snapshot.`}
        confirmLabel="Delete"
        danger
        loading={busyKey === 'delete_pkg'}
        onConfirm={confirmDeletePackage}
        onCancel={() => setDeletePkgTarget(null)}
      />

      {/* Freeze / Unfreeze Confirmation Modal */}
      <Modal
        visible={Boolean(freezeModal)}
        animationType="slide"
        onRequestClose={() => !busyKey && setFreezeModal(null)}
      >
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={freezeModal?.mode === 'freeze' ? 'Freeze Membership' : 'Unfreeze Membership'}
            subtitle={`${freezeModal?.record?.member?.fullName || ''} (${freezeModal?.record?.member?.memberCode || ''})`}
            onBackPress={() => !busyKey && setFreezeModal(null)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, gap: 12 }}>
            <AppCard highlight>
              <Text style={styles.cardTitle}>{freezeModal?.record?.packageName}</Text>
              {freezeModal?.mode === 'freeze' ? (
                <Text style={[styles.sub, { marginTop: 6, lineHeight: 19 }]}>
                  Freezing pauses the expiry countdown indefinitely with NO auto-unfreeze. Remaining paid days (
                  {freezeModal?.record?.remainingDays ?? 0} day(s)) will be preserved, original payment records stay untouched, and attendance check-ins will be blocked until you manually unfreeze.
                </Text>
              ) : (
                <Text style={[styles.sub, { marginTop: 6, lineHeight: 19 }]}>
                  Unfreezing immediately restores this membership to ACTIVE with{' '}
                  {freezeModal?.record?.remainingDays ?? 0} preserved paid day(s) remaining (projected expiry:{' '}
                  {new Date(
                    Date.now() + Number(freezeModal?.record?.remainingDays || 0) * 86400000
                  ).toLocaleDateString()}
                  ).
                </Text>
              )}
            </AppCard>

            <AppInput
              label={freezeModal?.mode === 'freeze' ? 'Freeze Reason (optional)' : 'Unfreeze Note (optional)'}
              value={freezeReason}
              onChangeText={setFreezeReason}
              placeholder={
                freezeModal?.mode === 'freeze'
                  ? 'e.g., Medical recovery / travel'
                  : 'e.g., Member returned to gym'
              }
            />

            <AppButton
              title={
                freezeModal?.mode === 'freeze'
                  ? 'Confirm Freeze Membership'
                  : 'Confirm Unfreeze & Resume'
              }
              loading={Boolean(busyKey)}
              onPress={handleFreezeToggle}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Freeze / Unfreeze History Modal */}
      <Modal
        visible={Boolean(historyModalRecord)}
        animationType="slide"
        onRequestClose={() => setHistoryModalRecord(null)}
      >
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title="Freeze & Unfreeze History"
            subtitle={`${historyModalRecord?.member?.fullName || ''} • ${historyModalRecord?.packageName || ''}`}
            onBackPress={() => setHistoryModalRecord(null)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, gap: 10 }}>
            {(historyModalRecord?.freezeHistory || [])
              .slice()
              .reverse()
              .map((h: any, idx: number) => (
                <AppCard key={idx}>
                  <View style={styles.rowBetween}>
                    <StatusBadge
                      status={h.action === 'freeze' ? 'frozen' : 'active'}
                      label={h.action === 'freeze' ? 'FROZEN' : 'UNFROZEN'}
                    />
                    <Text style={styles.sub}>{new Date(h.timestamp).toLocaleString()}</Text>
                  </View>
                  <Text style={[styles.sub, { marginTop: 8, color: COLORS.text }]}>
                    Admin: {h.adminName || 'Admin'} {h.adminEmail ? `(${h.adminEmail})` : ''}
                  </Text>
                  <Text style={styles.sub}>
                    Paid Days at Action: {h.remainingDaysAtAction ?? 0} day(s)
                    {h.action === 'unfreeze' && h.newExpiryDate
                      ? ` • New Expiry: ${new Date(h.newExpiryDate).toLocaleDateString()}`
                      : ''}
                  </Text>
                  {h.reason ? <Text style={styles.desc}>Reason: {h.reason}</Text> : null}
                </AppCard>
              ))}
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
  tabText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: COLORS.primaryBright },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  price: { color: COLORS.primaryBright, fontSize: 17, fontWeight: '900' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  desc: { color: COLORS.textMuted, fontSize: 12, marginTop: 8 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  lbl: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
});

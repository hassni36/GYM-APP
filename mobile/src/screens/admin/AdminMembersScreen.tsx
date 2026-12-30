import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Modal,
  ScrollView,
  Switch,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { MemberItem, MembershipPackage } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { StatusBadge } from '../../components/StatusBadge';
import { EmptyState } from '../../components/EmptyState';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { ConfirmModal } from '../../components/ConfirmModal';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
  onSelectMember: (memberId: string) => void;
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'inactive', label: 'Inactive' },
  { key: 'frozen', label: 'Frozen' },
  { key: 'expired', label: 'Expired' },
  { key: 'unpaid', label: 'Unpaid' },
];

export const AdminMembersScreen: React.FC<Props> = ({ onOpenMenu, onSelectMember }) => {
  const { publicConfig } = useAuth();
  const cur = publicConfig.currencySymbol || 'Rs.';

  const [members, setMembers] = useState<MemberItem[]>([]);
  const [packages, setPackages] = useState<MembershipPackage[]>([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Add/Edit Modal
  const [modalVisible, setModalVisible] = useState(false);
  const [editingMember, setEditingMember] = useState<MemberItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappConsent, setWhatsappConsent] = useState(true);
  const [age, setAge] = useState('');
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('Member@123');
  const [packageId, setPackageId] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');

  const [deleteTarget, setDeleteTarget] = useState<MemberItem | null>(null);

  const loadMembers = useCallback(async () => {
    try {
      const [mRes, pRes] = await Promise.all([
        api.get('/admin/members', { params: { filter, search, limit: 150 } }),
        api.get('/admin/memberships/packages'),
      ]);
      setMembers(mRes.data.data.members || []);
      setPackages(pRes.data.data || []);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter, search]);

  useEffect(() => {
    loadMembers();
  }, [loadMembers]);

  const openAddModal = () => {
    setEditingMember(null);
    setFullName('');
    setEmail('');
    setPhone('');
    setWhatsappNumber('');
    setWhatsappConsent(true);
    setAge('');
    setGender('male');
    setAddress('');
    setPassword('Member@123');
    setPackageId(packages[0]?._id || '');
    setPaidAmount(packages[0] ? String(packages[0].price) : '0');
    setStatus('active');
    setModalVisible(true);
  };

  const openEditModal = (m: MemberItem) => {
    setEditingMember(m);
    setFullName(m.fullName);
    setEmail(m.email);
    setPhone(m.phone);
    setWhatsappNumber(m.whatsappNumber || m.phone);
    setWhatsappConsent(m.whatsappConsent);
    setAge(m.age ? String(m.age) : '');
    setGender((m.gender as any) || 'male');
    setAddress(m.address || '');
    setStatus(m.status);
    setModalVisible(true);
  };

  const handleSave = async () => {
    if (!fullName.trim() || !email.trim() || !phone.trim()) {
      return Alert.alert('Required Fields', 'Full Name, Email, and Phone are required.');
    }
    setSaving(true);
    try {
      if (editingMember) {
        await api.put(`/admin/members/${editingMember._id}`, {
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          whatsappNumber: whatsappNumber.trim() || phone.trim(),
          whatsappConsent,
          age: age ? Number(age) : null,
          gender,
          address: address.trim(),
          status,
        });
      } else {
        await api.post('/admin/members', {
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          whatsappNumber: whatsappNumber.trim() || phone.trim(),
          whatsappConsent,
          age: age ? Number(age) : null,
          gender,
          address: address.trim(),
          password: password || 'Member@123',
          packageId: packageId || null,
          paidAmount: Number(paidAmount) || 0,
        });
      }
      setModalVisible(false);
      loadMembers();
    } catch (err) {
      Alert.alert('Save Failed', extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await api.delete(`/admin/members/${deleteTarget._id}`);
      setDeleteTarget(null);
      loadMembers();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Member Management"
        subtitle={`${members.length} members`}
        onMenuPress={onOpenMenu}
        rightAction={<AppButton title="+ Add" onPress={openAddModal} compact />}
      />

      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={18} color={COLORS.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search by Name, ID (GYM-1001), Phone..."
            placeholderTextColor={COLORS.textMuted}
            style={styles.searchInput}
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 10 }}>
          {FILTERS.map((f) => (
            <TouchableOpacity
              key={f.key}
              onPress={() => setFilter(f.key)}
              style={[styles.filterChip, filter === f.key && styles.filterChipActive]}
            >
              <Text style={[styles.filterText, filter === f.key && styles.filterTextActive]}>
                {f.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {loading ? (
        <View style={{ padding: SPACING.lg }}>
          <SkeletonLoader count={4} />
        </View>
      ) : (
        <FlatList
          data={members}
          keyExtractor={(item) => item._id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadMembers();
              }}
              tintColor={COLORS.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="people-outline"
              title="No members match this filter"
              subtitle="Add a new gym member or change your search criteria."
              actionLabel="Add Member"
              onAction={openAddModal}
            />
          }
          renderItem={({ item }) => (
            <TouchableOpacity activeOpacity={0.85} onPress={() => onSelectMember(item._id)}>
              <AppCard style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={styles.avatar}>
                    {item.profilePicture ? (
                      <Image source={{ uri: item.profilePicture }} style={styles.avatarImg} />
                    ) : (
                      <Text style={styles.avatarText}>
                        {item.fullName.slice(0, 2).toUpperCase()}
                      </Text>
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>{item.fullName}</Text>
                    <Text style={styles.meta}>
                      {item.memberCode} • {item.phone}
                    </Text>
                  </View>
                  <StatusBadge status={item.status} />
                </View>

                <View style={styles.badgesRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, flexWrap: 'wrap' }}>
                    <Text style={styles.infoText}>
                      Plan: <Text style={{ color: COLORS.text }}>{item.currentMembership?.packageName || 'None'}</Text>
                    </Text>
                    {item.membershipStatus && item.membershipStatus !== 'none' ? (
                      <StatusBadge status={item.membershipStatus} />
                    ) : null}
                  </View>
                  {item.paymentSummary && item.paymentSummary.remainingBalance > 0 ? (
                    <Text style={[styles.infoText, { color: COLORS.warning, fontWeight: '700' }]}>
                      Due: {cur} {item.paymentSummary.remainingBalance.toLocaleString()}
                    </Text>
                  ) : (
                    <Text style={[styles.infoText, { color: COLORS.primaryBright }]}>Fees Paid</Text>
                  )}
                </View>

                <View style={styles.actionsRow}>
                  <AppButton
                    title="Profile"
                    variant="secondary"
                    compact
                    onPress={() => onSelectMember(item._id)}
                    style={{ flex: 1 }}
                  />
                  <AppButton
                    title="Edit"
                    variant="ghost"
                    compact
                    onPress={() => openEditModal(item)}
                    style={{ flex: 1 }}
                  />
                  {item.status === 'active' ? (
                    <TouchableOpacity
                      onPress={() => setDeleteTarget(item)}
                      style={styles.deactBtn}
                    >
                      <Ionicons name="ban-outline" size={16} color={COLORS.danger} />
                    </TouchableOpacity>
                  ) : null}
                </View>
              </AppCard>
            </TouchableOpacity>
          )}
        />
      )}

      {/* Add / Edit Modal */}
      <Modal visible={modalVisible} animationType="slide" onRequestClose={() => setModalVisible(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={editingMember ? 'Edit Member' : 'Add New Member'}
            onBackPress={() => setModalVisible(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 50 }}>
            <AppInput label="Full Name *" value={fullName} onChangeText={setFullName} />
            <AppInput
              label="Email *"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
            />
            <AppInput label="Phone *" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
            <AppInput
              label="WhatsApp Number"
              value={whatsappNumber}
              onChangeText={setWhatsappNumber}
              placeholder="Same as phone if blank"
              keyboardType="phone-pad"
            />
            <AppInput label="Age" value={age} onChangeText={setAge} keyboardType="number-pad" />
            <AppInput label="Address" value={address} onChangeText={setAddress} />

            {!editingMember ? (
              <>
                <AppInput
                  label="Member Login Password"
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Default: Member@123"
                />
                <Text style={styles.sectionLbl}>ASSIGN INITIAL PACKAGE (OPTIONAL)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                  <TouchableOpacity
                    onPress={() => {
                      setPackageId('');
                      setPaidAmount('0');
                    }}
                    style={[styles.filterChip, !packageId && styles.filterChipActive]}
                  >
                    <Text style={[styles.filterText, !packageId && styles.filterTextActive]}>None</Text>
                  </TouchableOpacity>
                  {packages.map((p) => (
                    <TouchableOpacity
                      key={p._id}
                      onPress={() => {
                        setPackageId(p._id);
                        setPaidAmount(String(p.price));
                      }}
                      style={[styles.filterChip, packageId === p._id && styles.filterChipActive]}
                    >
                      <Text style={[styles.filterText, packageId === p._id && styles.filterTextActive]}>
                        {p.name} ({cur} {p.price})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                {packageId ? (
                  <AppInput
                    label={`Initial Paid Amount (${cur})`}
                    value={paidAmount}
                    onChangeText={setPaidAmount}
                    keyboardType="numeric"
                  />
                ) : null}
              </>
            ) : (
              <View style={styles.switchRow}>
                <Text style={{ color: COLORS.text, fontWeight: '700' }}>Active Member Status</Text>
                <Switch
                  value={status === 'active'}
                  onValueChange={(v) => setStatus(v ? 'active' : 'inactive')}
                  trackColor={{ false: COLORS.border, true: COLORS.primary }}
                />
              </View>
            )}

            <View style={styles.switchRow}>
              <Text style={{ color: COLORS.text, fontWeight: '700' }}>WhatsApp Consent Granted</Text>
              <Switch
                value={whatsappConsent}
                onValueChange={setWhatsappConsent}
                trackColor={{ false: COLORS.border, true: COLORS.primary }}
              />
            </View>

            <AppButton
              title={editingMember ? 'Save Changes' : 'Create Member'}
              onPress={handleSave}
              loading={saving}
              style={{ marginTop: 10 }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Deactivate Member?"
        message={`Deactivate ${deleteTarget?.fullName} (${deleteTarget?.memberCode})? Their login will be suspended while preserving history.`}
        confirmLabel="Deactivate"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  searchWrap: { padding: SPACING.lg, paddingBottom: SPACING.sm },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    height: 44,
    gap: 8,
  },
  searchInput: { flex: 1, color: COLORS.text, fontSize: 14 },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  filterChipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  filterText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  filterTextActive: { color: COLORS.primaryBright },
  list: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  card: { gap: 10 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: COLORS.primaryDim,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: '100%', height: '100%' },
  avatarText: { color: COLORS.primaryBright, fontWeight: '900', fontSize: 15 },
  name: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  meta: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  badgesRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  infoText: { color: COLORS.textSecondary, fontSize: 12 },
  actionsRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  deactBtn: {
    width: 38,
    height: 36,
    borderRadius: 8,
    backgroundColor: COLORS.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionLbl: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 8,
    marginTop: 6,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    padding: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 12,
  },
});

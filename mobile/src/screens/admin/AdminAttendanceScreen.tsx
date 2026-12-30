import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { MemberItem } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
  onOpenQrScanner?: () => void;
}

export const AdminAttendanceScreen: React.FC<Props> = ({ onOpenMenu, onOpenQrScanner }) => {
  const [dateFilter, setDateFilter] = useState(new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState('');
  const [records, setRecords] = useState<any[]>([]);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [memberTotals, setMemberTotals] = useState<Record<string, number>>({});
  const [stats, setStats] = useState({
    todayCount: 0,
    qrTodayCount: 0,
    monthlyCount: 0,
    invalidScanCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [aRes, mRes] = await Promise.all([
        api.get('/admin/attendance', {
          params: {
            date: dateFilter || undefined,
            memberCode: search.trim() || undefined,
          },
        }),
        api.get('/admin/members', { params: { filter: 'active', search, limit: 150 } }),
      ]);
      setRecords(aRes.data.data.records || []);
      setMemberTotals(aRes.data.data.memberTotals || {});
      setStats({
        todayCount: aRes.data.data.todayCount || 0,
        qrTodayCount: aRes.data.data.qrTodayCount || 0,
        monthlyCount: aRes.data.data.monthlyCount || 0,
        invalidScanCount: aRes.data.data.invalidScanCount || 0,
      });
      setMembers(mRes.data.data.members || []);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [dateFilter, search]);

  useEffect(() => {
    load();
  }, [load]);

  const markedMemberIds = new Set(records.map((r) => String(r.member?._id)));

  const markPresent = async (memberId: string) => {
    setMarkingId(memberId);
    try {
      await api.post('/admin/attendance/mark', {
        memberId,
        dateKey: dateFilter || new Date().toISOString().slice(0, 10),
      });
      await load();
    } catch (err) {
      Alert.alert('Attendance Notice', extractApiError(err));
    } finally {
      setMarkingId(null);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Attendance Management"
        subtitle={`Today: ${stats.todayCount} (QR: ${stats.qrTodayCount}) • Month: ${stats.monthlyCount}`}
        onMenuPress={onOpenMenu}
        rightAction={
          onOpenQrScanner ? (
            <TouchableOpacity onPress={onOpenQrScanner} style={styles.qrHeaderBtn}>
              <Ionicons name="qr-code-outline" size={16} color="#041208" />
              <Text style={styles.qrHeaderText}>Scan QR</Text>
            </TouchableOpacity>
          ) : undefined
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
        <View style={styles.controlsRow}>
          <View style={[styles.inputBox, { flex: 1.4 }]}>
            <Ionicons name="search" size={16} color={COLORS.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Member ID or Name..."
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
          <View style={[styles.inputBox, { flex: 1 }]}>
            <Ionicons name="calendar-outline" size={16} color={COLORS.textMuted} />
            <TextInput
              value={dateFilter}
              onChangeText={setDateFilter}
              placeholder="YYYY-MM-DD"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />
          </View>
        </View>

        {loading ? (
          <SkeletonLoader count={4} />
        ) : (
          <>
            <Text style={styles.sectionTitle}>Quick Mark Attendance ({dateFilter || 'Today'})</Text>
            {members.map((m) => {
              const isMarked = markedMemberIds.has(String(m._id));
              const isFrozen = m.membershipStatus === 'frozen';
              return (
                <AppCard key={m._id} style={styles.rowCard}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.name}>{m.fullName}</Text>
                    <Text style={styles.sub}>
                      {m.memberCode} • Total Visits: {memberTotals[m._id] || 0}
                    </Text>
                  </View>
                  {isFrozen ? (
                    <StatusBadge status="frozen" label="FROZEN • BLOCKED" />
                  ) : isMarked ? (
                    <StatusBadge status="present" label="MARKED" />
                  ) : (
                    <AppButton
                      title="Mark Present"
                      compact
                      loading={markingId === m._id}
                      disabled={Boolean(markingId)}
                      onPress={() => markPresent(m._id)}
                    />
                  )}
                </AppCard>
              );
            })}

            <Text style={[styles.sectionTitle, { marginTop: 12 }]}>
              Attendance Log ({records.length})
            </Text>
            {records.map((r) => (
              <AppCard key={r._id} style={styles.rowCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>{r.member?.fullName}</Text>
                  <Text style={styles.sub}>
                    {r.member?.memberCode} • {r.dateKey} •{' '}
                    {new Date(r.checkInTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}{' '}
                    • {r.source === 'qr' ? 'QR Scan' : 'Manual'}
                  </Text>
                </View>
                <StatusBadge status={r.source === 'qr' ? 'info' : 'present'} label={r.source === 'qr' ? 'QR CHECK-IN' : 'PRESENT'} />
              </AppCard>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  controlsRow: { flexDirection: 'row', gap: 8 },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    height: 42,
    gap: 6,
  },
  input: { flex: 1, color: COLORS.text, fontSize: 13 },
  sectionTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800', marginTop: 4 },
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
  },
  name: { color: COLORS.text, fontSize: 15, fontWeight: '700' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  qrHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.primaryBright,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
  },
  qrHeaderText: { color: '#041208', fontSize: 12, fontWeight: '800' },
});

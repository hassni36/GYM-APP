import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { EmptyState } from '../../components/EmptyState';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

const ACTION_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'auth', label: 'Auth' },
  { key: 'member', label: 'Members' },
  { key: 'membership', label: 'Memberships' },
  { key: 'payment', label: 'Payments' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'workout', label: 'Workouts' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'notifications', label: 'Alerts' },
  { key: 'settings', label: 'Settings' },
];

const DATE_PRESETS = [
  { key: 'all', label: 'All Time' },
  { key: 'today', label: 'Today' },
  { key: '7d', label: 'Last 7 Days' },
  { key: '30d', label: 'Last 30 Days' },
];

export const AdminAuditLogsScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const [logs, setLogs] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [datePreset, setDatePreset] = useState('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const computeStartDate = (preset: string) => {
    const now = new Date();
    if (preset === 'today') return now.toISOString().slice(0, 10);
    if (preset === '7d') return new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
    if (preset === '30d') return new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10);
    return undefined;
  };

  const fetchLogs = useCallback(
    async (targetPage = 1, append = false) => {
      try {
        setError('');
        const res = await api.get('/admin/audit-logs', {
          params: {
            search: search.trim() || undefined,
            action: actionFilter,
            startDate: computeStartDate(datePreset),
            page: targetPage,
            limit: 30,
          },
        });
        const items = res.data?.data || [];
        const pg = res.data?.pagination || { total: items.length, page: targetPage, totalPages: 1 };
        setLogs((prev) => (append ? [...prev, ...items] : items));
        setPage(pg.page);
        setTotalPages(pg.totalPages);
        setTotalCount(pg.total);
      } catch (err) {
        setError(extractApiError(err, 'Failed to load audit logs'));
      } finally {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
      }
    },
    [search, actionFilter, datePreset]
  );

  useEffect(() => {
    setLoading(true);
    fetchLogs(1, false);
  }, [fetchLogs]);

  const badgeTone = (action: string) => {
    const a = String(action || '').toLowerCase();
    if (a.includes('delete') || a.includes('reject') || a.includes('deactivate')) return 'failed';
    if (a.includes('create') || a.includes('approve') || a.includes('login')) return 'active';
    return 'info';
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Security Audit Logs"
        subtitle={`${totalCount} recorded event(s)`}
        onMenuPress={onOpenMenu}
      />

      <View style={styles.filterBlock}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={16} color={COLORS.textMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search action, admin email, member ID..."
            placeholderTextColor={COLORS.textMuted}
            style={styles.searchInput}
          />
          {search ? (
            <TouchableOpacity onPress={() => setSearch('')}>
              <Ionicons name="close-circle" size={18} color={COLORS.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {DATE_PRESETS.map((dp) => (
            <TouchableOpacity
              key={dp.key}
              onPress={() => setDatePreset(dp.key)}
              style={[styles.chip, datePreset === dp.key && styles.chipActive]}
            >
              <Text style={[styles.chipText, datePreset === dp.key && styles.chipTextActive]}>
                {dp.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {ACTION_FILTERS.map((af) => (
            <TouchableOpacity
              key={af.key}
              onPress={() => setActionFilter(af.key)}
              style={[styles.chip, actionFilter === af.key && styles.chipActive]}
            >
              <Text style={[styles.chipText, actionFilter === af.key && styles.chipTextActive]}>
                {af.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              fetchLogs(1, false);
            }}
            tintColor={COLORS.primary}
          />
        }
      >
        {loading ? (
          <SkeletonLoader count={5} />
        ) : error ? (
          <AppCard>
            <Text style={styles.errorText}>{error}</Text>
            <AppButton
              title="Retry"
              variant="secondary"
              compact
              onPress={() => {
                setLoading(true);
                fetchLogs(1, false);
              }}
              style={{ marginTop: 10 }}
            />
          </AppCard>
        ) : logs.length === 0 ? (
          <EmptyState
            icon="shield-checkmark-outline"
            title="No Audit Logs Match"
            subtitle="Try clearing your search query or adjusting the date/action filters."
          />
        ) : (
          <>
            {logs.map((log) => (
              <AppCard key={log._id} style={styles.logCard}>
                <View style={styles.rowBetween}>
                  <StatusBadge status={badgeTone(log.action)} label={log.action} />
                  <Text style={styles.timeText}>
                    {new Date(log.createdAt).toLocaleString()}
                  </Text>
                </View>
                <Text style={styles.summary}>{log.summary}</Text>
                <View style={styles.metaRow}>
                  <Text style={styles.metaText}>
                    Actor: {log.actorUser ? `${log.actorUser.name} (${log.actorUser.email})` : log.actorRole || 'system'}
                  </Text>
                  <Text style={styles.metaText}>
                    Entity: {log.entityType}
                    {log.entityId ? ` #${String(log.entityId).slice(0, 12)}` : ''}
                  </Text>
                </View>
              </AppCard>
            ))}

            {page < totalPages ? (
              <AppButton
                title={`Load More (${page}/${totalPages})`}
                variant="secondary"
                loading={loadingMore}
                onPress={() => {
                  setLoadingMore(true);
                  fetchLogs(page + 1, true);
                }}
              />
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  filterBlock: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    gap: 8,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
  },
  searchInput: { flex: 1, color: COLORS.text, fontSize: 13 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  chipText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
  scroll: { padding: SPACING.lg, gap: SPACING.sm, paddingBottom: 40 },
  logCard: { padding: SPACING.md, gap: 6 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  timeText: { color: COLORS.textMuted, fontSize: 11 },
  summary: { color: COLORS.text, fontSize: 13, fontWeight: '700', marginTop: 2 },
  metaRow: { gap: 2, marginTop: 2 },
  metaText: { color: COLORS.textSecondary, fontSize: 11 },
  errorText: { color: COLORS.danger, fontSize: 13, fontWeight: '700' },
});

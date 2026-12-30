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
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { StatTile } from '../../components/StatTile';
import { StatusBadge } from '../../components/StatusBadge';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const UserAttendanceScreen: React.FC = () => {
  const currentMonthKey = new Date().toISOString().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const load = useCallback(async (monthKey: string) => {
    setErrorMsg('');
    try {
      const res = await api.get('/member/attendance', { params: { month: monthKey } });
      setData(res.data.data);
    } catch (err) {
      setErrorMsg(extractApiError(err, 'Failed to load attendance'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    load(selectedMonth);
  }, [load, selectedMonth]);

  const canGoNext = selectedMonth < currentMonthKey;

  const markedSet = new Set<string>(data?.markedDates || []);
  const activeMonth = data?.activeMonth || selectedMonth;
  const [yr, mo] = activeMonth.split('-').map(Number);
  const daysInMonth = yr && mo ? new Date(yr, mo, 0).getDate() : 30;
  const startWeekday = yr && mo ? new Date(yr, mo - 1, 1).getDay() : 0;

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="My Attendance" subtitle="Read-only verified check-ins" />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load(selectedMonth);
            }}
            tintColor={COLORS.primary}
          />
        }
      >
        {/* Month Selector */}
        <AppCard style={styles.monthBar}>
          <TouchableOpacity
            onPress={() => setSelectedMonth((prev) => shiftMonth(prev, -1))}
            style={styles.monthNavBtn}
            disabled={loading}
          >
            <Ionicons name="chevron-back" size={20} color={COLORS.text} />
          </TouchableOpacity>

          <View style={{ alignItems: 'center' }}>
            <Text style={styles.monthLabel}>{formatMonthLabel(selectedMonth)}</Text>
            <Text style={styles.monthSub}>{selectedMonth}</Text>
          </View>

          <TouchableOpacity
            onPress={() => canGoNext && setSelectedMonth((prev) => shiftMonth(prev, 1))}
            style={[styles.monthNavBtn, (!canGoNext || loading) && styles.monthNavDisabled]}
            disabled={!canGoNext || loading}
          >
            <Ionicons
              name="chevron-forward"
              size={20}
              color={canGoNext ? COLORS.text : COLORS.textMuted}
            />
          </TouchableOpacity>
        </AppCard>

        {loading ? (
          <SkeletonLoader count={3} />
        ) : errorMsg ? (
          <AppCard>
            <Text style={styles.errorText}>{errorMsg}</Text>
            <AppButton
              title="Retry"
              variant="secondary"
              compact
              onPress={() => {
                setLoading(true);
                load(selectedMonth);
              }}
              style={{ marginTop: 10 }}
            />
          </AppCard>
        ) : data ? (
          <>
            <View style={styles.grid}>
              <StatTile label="Total Visits" value={data.totalAttendance ?? 0} icon="trophy" />
              <StatTile
                label={formatMonthLabel(selectedMonth).split(' ')[0]}
                value={data.monthlyAttendance ?? 0}
                icon="calendar"
                accent={COLORS.primaryBright}
              />
            </View>

            <AppCard>
              <View style={styles.rowBetween}>
                <Text style={styles.title}>Today&apos;s Status ({data.todayKey})</Text>
                <StatusBadge
                  status={data.presentToday ? 'present' : 'pending'}
                  label={data.presentToday ? 'CHECKED IN' : 'NOT MARKED'}
                />
              </View>
            </AppCard>

            <AppCard>
              <Text style={styles.title}>Monthly Calendar ({formatMonthLabel(activeMonth)})</Text>
              <View style={styles.weekHeaderRow}>
                {WEEKDAYS.map((w) => (
                  <Text key={w} style={styles.weekLbl}>
                    {w}
                  </Text>
                ))}
              </View>
              <View style={styles.calendarGrid}>
                {Array.from({ length: startWeekday }).map((_, idx) => (
                  <View key={`empty-${idx}`} style={styles.emptyCell} />
                ))}
                {Array.from({ length: daysInMonth }).map((_, idx) => {
                  const day = idx + 1;
                  const key = `${activeMonth}-${String(day).padStart(2, '0')}`;
                  const present = markedSet.has(key);
                  return (
                    <View
                      key={key}
                      style={[styles.dayCell, present && styles.dayCellPresent]}
                    >
                      <Text style={[styles.dayText, present && styles.dayTextPresent]}>{day}</Text>
                    </View>
                  );
                })}
              </View>
              {(data.markedDates || []).length === 0 ? (
                <Text style={styles.emptyMonthNote}>
                  No check-ins recorded for {formatMonthLabel(activeMonth)}.
                </Text>
              ) : null}
            </AppCard>

            <AppCard>
              <Text style={styles.title}>
                Check-In History ({formatMonthLabel(activeMonth)})
              </Text>
              {(data.history || []).filter((a: any) => String(a.dateKey).startsWith(activeMonth)).length === 0 ? (
                <Text style={styles.sub}>No attendance recorded in this month.</Text>
              ) : (
                data.history
                  .filter((a: any) => String(a.dateKey).startsWith(activeMonth))
                  .map((a: any) => (
                    <View key={a._id} style={styles.rowItem}>
                      <View>
                        <Text style={styles.rowDate}>{a.dateKey}</Text>
                        <Text style={styles.sub}>
                          Check-in:{' '}
                          {new Date(a.checkInTime).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}{' '}
                          • {a.source === 'qr' ? 'Smart QR' : 'Staff Check-in'}
                        </Text>
                      </View>
                      <StatusBadge status={a.source === 'qr' ? 'info' : a.status} label={a.source === 'qr' ? 'QR CHECK-IN' : undefined} />
                    </View>
                  ))
              )}
            </AppCard>
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.md,
  },
  monthNavBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthNavDisabled: { opacity: 0.45 },
  monthLabel: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  monthSub: { color: COLORS.textMuted, fontSize: 11, marginTop: 1 },
  grid: { flexDirection: 'row', gap: SPACING.md },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginBottom: 8 },
  weekHeaderRow: { flexDirection: 'row', marginTop: 4, marginBottom: 6 },
  weekLbl: {
    width: '14.28%',
    textAlign: 'center',
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 },
  emptyCell: { width: '14.28%', aspectRatio: 1 },
  dayCell: {
    width: '13.2%',
    marginHorizontal: '0.54%',
    aspectRatio: 1,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayCellPresent: { backgroundColor: COLORS.primary, borderColor: COLORS.primaryBright },
  dayText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  dayTextPresent: { color: '#041208', fontWeight: '900' },
  emptyMonthNote: { color: COLORS.textMuted, fontSize: 12, marginTop: 10, textAlign: 'center' },
  rowItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  rowDate: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  sub: { color: COLORS.textSecondary, fontSize: 12 },
  errorText: { color: COLORS.danger, fontSize: 13, fontWeight: '700' },
});

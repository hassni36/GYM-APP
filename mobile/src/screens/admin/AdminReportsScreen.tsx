import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, TouchableOpacity, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import { api, extractApiError } from '../../api/client';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

const REPORT_TYPES = [
  { key: 'daily_revenue', label: 'Daily Revenue' },
  { key: 'weekly_revenue', label: 'Weekly Revenue' },
  { key: 'monthly_revenue', label: 'Monthly Revenue' },
  { key: 'yearly_revenue', label: 'Yearly Revenue' },
  { key: 'pending_fees', label: 'Pending Fees' },
  { key: 'active_members', label: 'Active Members' },
  { key: 'expired_memberships', label: 'Expired Plans' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'new_registrations', label: 'New Registrations' },
];

export const AdminReportsScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const [reportType, setReportType] = useState('monthly_revenue');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/admin/reports', {
        params: {
          type: reportType,
          startDate: startDate.trim() || undefined,
          endDate: endDate.trim() || undefined,
          format: 'json',
        },
      });
      setReport(res.data.data);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [reportType, startDate, endDate]);

  useEffect(() => {
    load();
  }, [load]);

  const exportCsv = async () => {
    if (!report) return;
    try {
      const res = await api.get('/admin/reports', {
        params: { type: reportType, startDate: startDate || undefined, endDate: endDate || undefined, format: 'csv' },
        responseType: 'text',
      });
      const uri = `${FileSystem.documentDirectory}${reportType}.csv`;
      await FileSystem.writeAsStringAsync(uri, res.data, { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri);
      } else {
        Alert.alert('Saved', `CSV exported to ${uri}`);
      }
    } catch (err) {
      Alert.alert('Export Error', extractApiError(err));
    }
  };

  const exportPdf = async () => {
    if (!report) return;
    const rowsHtml = (report.rows || [])
      .map((r: any[]) => `<tr>${r.map((c) => `<td style="border:1px solid #ddd;padding:6px;">${c}</td>`).join('')}</tr>`)
      .join('');
    const html = `<html><body style="font-family:Arial;padding:20px;">
      <h2>${report.title}</h2>
      <table style="border-collapse:collapse;width:100%;font-size:12px;">
        <thead><tr>${(report.columns || []).map((c: string) => `<th style="border:1px solid #ddd;padding:6px;background:#f4f4f4;">${c}</th>`).join('')}</tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </body></html>`;
    try {
      await Print.printAsync({ html });
    } catch {
      // User dismissed print dialog
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Reports & Analytics" onMenuPress={onOpenMenu} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {REPORT_TYPES.map((rt) => (
            <TouchableOpacity
              key={rt.key}
              onPress={() => setReportType(rt.key)}
              style={[styles.chip, reportType === rt.key && styles.chipActive]}
            >
              <Text style={[styles.chipText, reportType === rt.key && styles.chipTextActive]}>
                {rt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}>
            <AppInput label="From (YYYY-MM-DD)" value={startDate} onChangeText={setStartDate} placeholder="Optional" />
          </View>
          <View style={{ flex: 1 }}>
            <AppInput label="To (YYYY-MM-DD)" value={endDate} onChangeText={setEndDate} placeholder="Optional" />
          </View>
        </View>

        <View style={{ flexDirection: 'row', gap: 8 }}>
          <AppButton title="Apply Filter" compact onPress={load} style={{ flex: 1 }} />
          <AppButton title="Export CSV" variant="secondary" compact icon="download-outline" onPress={exportCsv} style={{ flex: 1 }} />
          <AppButton title="Export PDF" variant="ghost" compact icon="document-outline" onPress={exportPdf} style={{ flex: 1 }} />
        </View>

        {loading ? (
          <SkeletonLoader count={3} />
        ) : report ? (
          <AppCard>
            <Text style={styles.rTitle}>{report.title}</Text>
            <Text style={styles.rSummary}>
              {Object.entries(report.summary || {})
                .map(([k, v]) => `${k}: ${v}`)
                .join('  •  ')}
            </Text>
            {(report.rows || []).length === 0 ? (
              <Text style={styles.empty}>No records found for this filter.</Text>
            ) : (
              report.rows.slice(0, 60).map((r: any[], idx: number) => (
                <View key={idx} style={styles.rowItem}>
                  <Text style={styles.rowText}>{r.join('  |  ')}</Text>
                </View>
              ))
            )}
          </AppCard>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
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
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
  rTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  rSummary: { color: COLORS.primaryBright, fontSize: 13, fontWeight: '700', marginTop: 4, marginBottom: 10 },
  empty: { color: COLORS.textMuted, fontSize: 13 },
  rowItem: {
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  rowText: { color: COLORS.textSecondary, fontSize: 12 },
});

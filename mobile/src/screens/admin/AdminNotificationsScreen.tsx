import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, extractApiError } from '../../api/client';
import { MemberItem } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { StatusBadge } from '../../components/StatusBadge';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

const CATEGORIES = [
  { key: 'announcement', label: 'Announcement' },
  { key: 'payment', label: 'Payment Reminder' },
  { key: 'expiry', label: 'Expiry Alert' },
  { key: 'workout', label: 'Workout Update' },
];

export const AdminNotificationsScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const [target, setTarget] = useState<'all' | 'selected'>('all');
  const [category, setCategory] = useState('announcement');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [sending, setSending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [mRes, nRes] = await Promise.all([
        api.get('/admin/members?limit=150'),
        api.get('/admin/notifications'),
      ]);
      setMembers(mRes.data.data.members || []);
      setHistory(nRes.data.data || []);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSend = async () => {
    if (!title.trim() || !body.trim()) {
      return Alert.alert('Required', 'Notification title and message body are required.');
    }
    if (target === 'selected' && selectedIds.length === 0) {
      return Alert.alert('Select Members', 'Select at least one member.');
    }
    setSending(true);
    try {
      const res = await api.post('/admin/notifications/send', {
        target,
        memberIds: selectedIds,
        title: title.trim(),
        body: body.trim(),
        category,
      });
      Alert.alert('Sent', `Notification delivered to ${res.data.data.count} member(s).`);
      setTitle('');
      setBody('');
      load();
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="Push & In-App Notifications" onMenuPress={onOpenMenu} />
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
        <AppCard>
          <Text style={styles.sectionTitle}>Broadcast Center</Text>

          <View style={styles.rowGap}>
            {(['all', 'selected'] as const).map((t) => (
              <TouchableOpacity
                key={t}
                onPress={() => setTarget(t)}
                style={[styles.chip, { flex: 1, alignItems: 'center' }, target === t && styles.chipActive]}
              >
                <Text style={[styles.chipText, target === t && styles.chipTextActive]}>
                  {t === 'all' ? 'All Active Members' : 'Selected Members'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 12 }}>
            {CATEGORIES.map((c) => (
              <TouchableOpacity
                key={c.key}
                onPress={() => setCategory(c.key)}
                style={[styles.chip, { marginRight: 8 }, category === c.key && styles.chipActive]}
              >
                <Text style={[styles.chipText, category === c.key && styles.chipTextActive]}>
                  {c.label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {target === 'selected' ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {members.map((m) => {
                const active = selectedIds.includes(m._id);
                return (
                  <TouchableOpacity
                    key={m._id}
                    onPress={() =>
                      setSelectedIds((prev) =>
                        prev.includes(m._id) ? prev.filter((x) => x !== m._id) : [...prev, m._id]
                      )
                    }
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{m.fullName}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          <AppInput label="Title" value={title} onChangeText={setTitle} placeholder="Important Gym Update" />
          <AppInput
            label="Message"
            value={body}
            onChangeText={setBody}
            multiline
            placeholder="Write announcement or reminder..."
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />
          <AppButton title="Send Notification" icon="notifications" onPress={handleSend} loading={sending} />
        </AppCard>

        <Text style={styles.sectionTitle}>Recent Dispatched Notifications ({history.length})</Text>
        {history.slice(0, 25).map((n) => (
          <AppCard key={n._id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={styles.nTitle}>{n.title}</Text>
              <StatusBadge status={n.isRead ? 'read' : 'info'} label={n.category} />
            </View>
            <Text style={styles.nBody}>{n.body}</Text>
            <Text style={styles.nMeta}>
              To: {n.recipientMember?.fullName || 'Member'} • {new Date(n.createdAt).toLocaleString()}
            </Text>
          </AppCard>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  sectionTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800', marginBottom: 8 },
  rowGap: { flexDirection: 'row', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
  nTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800', flex: 1, marginRight: 8 },
  nBody: { color: COLORS.textSecondary, fontSize: 13, marginTop: 4 },
  nMeta: { color: COLORS.textMuted, fontSize: 11, marginTop: 6 },
});

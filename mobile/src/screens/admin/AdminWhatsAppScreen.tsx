import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  Linking,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { WhatsAppMemberRow, WhatsAppTemplate } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { StatTile } from '../../components/StatTile';
import { StatusBadge } from '../../components/StatusBadge';
import { ConfirmModal } from '../../components/ConfirmModal';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

const WA_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unpaid', label: 'Unpaid' },
  { key: 'partially_paid', label: 'Partial' },
  { key: 'expired', label: 'Expired' },
  { key: 'expiring_soon', label: 'Expiring Soon' },
];

export const AdminWhatsAppScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const { publicConfig } = useAuth();
  const cur = publicConfig.currencySymbol || 'Rs.';

  const [tab, setTab] = useState<'compose' | 'templates' | 'logs'>('compose');
  const [stats, setStats] = useState<any>({});
  const [members, setMembers] = useState<WhatsAppMemberRow[]>([]);
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [gymName, setGymName] = useState('Fitness Freak');

  const [filter, setFilter] = useState('unpaid');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const [composeModal, setComposeModal] = useState(false);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState('fee_reminder');
  const [customMessage, setCustomMessage] = useState('');
  const [confirmVisible, setConfirmVisible] = useState(false);
  const [sending, setSending] = useState(false);

  // Template Create / Edit / Delete
  const [tplModal, setTplModal] = useState(false);
  const [editingTpl, setEditingTpl] = useState<any>(null);
  const [tplKey, setTplKey] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('custom');
  const [tplBody, setTplBody] = useState('');
  const [tplMetaName, setTplMetaName] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);
  const [deleteTplTarget, setDeleteTplTarget] = useState<any>(null);
  const [deletingTpl, setDeletingTpl] = useState(false);

  // Click-to-Chat fallback results modal (when Cloud API isn't configured)
  const [fallbackResults, setFallbackResults] = useState<any[]>([]);
  const [fallbackModalVisible, setFallbackModalVisible] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/admin/whatsapp/overview', {
        params: { filter, search },
      });
      const d = res.data.data;
      setStats(d.stats || {});
      setMembers(d.members || []);
      setTemplates(d.templates || []);
      setLogs(d.recentLogs || []);
      setGymName(d.gymName || 'Fitness Freak');
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [filter, search]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const allSelected = members.length > 0 && members.every((m) => selectedIds.includes(m._id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(members.map((m) => m._id));
    }
  };

  const activeTemplate = templates.find((t) => t.key === selectedTemplateKey);

  const buildPreview = () => {
    const sample = members.find((m) => selectedIds.includes(m._id)) || members[0];
    if (!sample) return '';
    const baseText =
      selectedTemplateKey === 'custom'
        ? customMessage
        : activeTemplate?.bodyText || '';
    return baseText
      .replace(/{{\s*name\s*}}/g, sample.fullName)
      .replace(/{{\s*amount\s*}}/g, String(sample.totalFee || 0))
      .replace(/{{\s*remaining_amount\s*}}/g, String(sample.remainingFee || 0))
      .replace(
        /{{\s*expiry_date\s*}}/g,
        sample.expiryDate ? new Date(sample.expiryDate).toLocaleDateString() : 'N/A'
      )
      .replace(/{{\s*gym_name\s*}}/g, gymName)
      .replace(/{{\s*custom_message\s*}}/g, customMessage || '[Your custom message]');
  };

  const executeBulkSend = async () => {
    setSending(true);
    try {
      const res = await api.post('/admin/whatsapp/send', {
        memberIds: selectedIds,
        templateKey: selectedTemplateKey,
        customMessage,
      });
      const result = res.data.data;
      setConfirmVisible(false);
      setComposeModal(false);

      if (result.mode === 'click_to_chat') {
        const items = (result.results || []).filter((r: any) => r.clickToChatUrl);
        setFallbackResults(items);
        setFallbackModalVisible(true);
      } else {
        const sentCount = (result.results || []).filter((r: any) => r.status === 'sent').length;
        const failCount = (result.results || []).filter((r: any) => r.status === 'failed').length;
        Alert.alert(
          'Bulk WhatsApp Complete',
          `Sent via Cloud API: ${sentCount}\nFailed/Skipped: ${failCount}`
        );
      }
      load();
    } catch (err) {
      Alert.alert('Dispatch Error', extractApiError(err));
    } finally {
      setSending(false);
    }
  };

  const openCreateTemplate = () => {
    setEditingTpl(null);
    setTplKey('');
    setTplName('');
    setTplCategory('custom');
    setTplBody('Assalam-o-Alaikum {{name}},\n\nMessage from {{gym_name}}.');
    setTplMetaName('');
    setTplModal(true);
  };

  const openEditTemplate = (t: any) => {
    setEditingTpl(t);
    setTplKey(t.key);
    setTplName(t.name);
    setTplCategory(t.category || 'custom');
    setTplBody(t.bodyText || '');
    setTplMetaName(t.metaTemplateName || '');
    setTplModal(true);
  };

  const extractPlaceholders = (text: string): string[] => {
    const found = new Set<string>();
    const matches = text.matchAll(/{{\s*([a-zA-Z0-9_]+)\s*}}/g);
    for (const m of matches) {
      if (m[1]) found.add(m[1]);
    }
    return found.size > 0 ? [...found] : ['name', 'gym_name'];
  };

  const saveTemplate = async () => {
    const cleanName = tplName.trim();
    const cleanBody = tplBody.trim();
    if (cleanName.length < 2) {
      return Alert.alert('Invalid Title', 'Template name must be at least 2 characters.');
    }
    if (cleanBody.length < 5) {
      return Alert.alert('Invalid Message', 'Template body must be at least 5 characters.');
    }
    const cleanKey = (tplKey || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_')).replace(
      /^_+|_+$/g,
      ''
    );
    if (!editingTpl && !/^[a-z0-9_]{2,60}$/i.test(cleanKey)) {
      return Alert.alert(
        'Invalid Key',
        'Template key must use 2-60 letters, numbers, or underscores.'
      );
    }

    setSavingTpl(true);
    try {
      const payload = {
        name: cleanName,
        category: tplCategory,
        bodyText: cleanBody,
        metaTemplateName: tplMetaName.trim(),
        variables: extractPlaceholders(cleanBody),
      };
      if (editingTpl) {
        await api.put(`/admin/whatsapp/templates/${editingTpl.key}`, payload);
      } else {
        await api.post('/admin/whatsapp/templates', { ...payload, key: cleanKey });
      }
      setTplModal(false);
      await load();
    } catch (err) {
      Alert.alert('Save Failed', extractApiError(err));
    } finally {
      setSavingTpl(false);
    }
  };

  const confirmDeleteTemplate = async () => {
    if (!deleteTplTarget) return;
    setDeletingTpl(true);
    try {
      await api.delete(`/admin/whatsapp/templates/${deleteTplTarget.key}`);
      setDeleteTplTarget(null);
      await load();
    } catch (err) {
      Alert.alert('Delete Failed', extractApiError(err));
    } finally {
      setDeletingTpl(false);
    }
  };

  const previewTemplateSample = (bodyText: string) =>
    String(bodyText || '')
      .replace(/{{\s*name\s*}}/g, 'Ali Raza')
      .replace(/{{\s*amount\s*}}/g, '5000')
      .replace(/{{\s*remaining_amount\s*}}/g, '2500')
      .replace(/{{\s*expiry_date\s*}}/g, '31 Dec 2026')
      .replace(/{{\s*gym_name\s*}}/g, gymName)
      .replace(/{{\s*custom_message\s*}}/g, 'Sample announcement');

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="WhatsApp Messaging"
        subtitle={
          stats.cloudApiConfigured
            ? 'Official Cloud API Connected'
            : 'Click-to-Chat Fallback Mode'
        }
        onMenuPress={onOpenMenu}
        rightAction={
          selectedIds.length > 0 ? (
            <AppButton
              title={`Send (${selectedIds.length})`}
              variant="whatsapp"
              compact
              icon="logo-whatsapp"
              onPress={() => setComposeModal(true)}
            />
          ) : null
        }
      />

      <View style={styles.tabRow}>
        <TouchableOpacity
          onPress={() => setTab('compose')}
          style={[styles.tabBtn, tab === 'compose' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'compose' && styles.tabTextActive]}>
            Bulk Send
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('templates')}
          style={[styles.tabBtn, tab === 'templates' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'templates' && styles.tabTextActive]}>
            Templates ({templates.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('logs')}
          style={[styles.tabBtn, tab === 'logs' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'logs' && styles.tabTextActive]}>
            Logs ({logs.length})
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
        {/* WhatsApp Dashboard KPIs */}
        <View style={styles.grid}>
          <StatTile label="Total Members" value={stats.totalMembers ?? 0} icon="people" />
          <StatTile
            label="With WhatsApp"
            value={stats.membersWithWhatsApp ?? 0}
            icon="logo-whatsapp"
            accent={COLORS.whatsapp}
          />
          <StatTile
            label="Unpaid Members"
            value={stats.unpaidMembers ?? 0}
            icon="cash"
            accent={COLORS.warning}
          />
          <StatTile
            label="Expired / Expiring"
            value={`${stats.expiredMembers ?? 0} / ${stats.expiringSoonMembers ?? 0}`}
            icon="time"
            accent={COLORS.danger}
          />
        </View>

        {tab === 'compose' ? (
          <>
            <View style={styles.searchBox}>
              <Ionicons name="search" size={16} color={COLORS.textMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search member name, ID, WhatsApp..."
                placeholderTextColor={COLORS.textMuted}
                style={styles.searchInput}
              />
            </View>

            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {WA_FILTERS.map((f) => (
                <TouchableOpacity
                  key={f.key}
                  onPress={() => {
                    setFilter(f.key);
                    setSelectedIds([]);
                  }}
                  style={[styles.chip, filter === f.key && styles.chipActive]}
                >
                  <Text style={[styles.chipText, filter === f.key && styles.chipTextActive]}>
                    {f.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={styles.selectBar}>
              <TouchableOpacity onPress={toggleSelectAll} style={styles.selectAllBtn}>
                <Ionicons
                  name={allSelected ? 'checkbox' : 'square-outline'}
                  size={20}
                  color={COLORS.whatsapp}
                />
                <Text style={styles.selectAllText}>
                  {allSelected ? 'Deselect All' : `Select All (${members.length})`}
                </Text>
              </TouchableOpacity>
              <AppButton
                title={`Send WhatsApp (${selectedIds.length})`}
                variant="whatsapp"
                compact
                disabled={selectedIds.length === 0}
                onPress={() => setComposeModal(true)}
              />
            </View>

            {loading ? (
              <SkeletonLoader count={4} />
            ) : (
              members.map((m) => {
                const checked = selectedIds.includes(m._id);
                return (
                  <TouchableOpacity
                    key={m._id}
                    onPress={() => toggleSelect(m._id)}
                    activeOpacity={0.8}
                  >
                    <AppCard style={[styles.memberCard, checked && styles.memberCardChecked]}>
                      <Ionicons
                        name={checked ? 'checkbox' : 'square-outline'}
                        size={22}
                        color={checked ? COLORS.whatsapp : COLORS.textMuted}
                      />
                      <View style={{ flex: 1, marginLeft: 10 }}>
                        <Text style={styles.mName}>
                          {m.fullName} <Text style={styles.mCode}>({m.memberCode})</Text>
                        </Text>
                        <Text style={styles.mSub}>
                          WA: {m.whatsappNumber || 'N/A'} • Consent: {m.whatsappConsent ? 'Yes' : 'No'}
                        </Text>
                        <View style={styles.mBadges}>
                          <StatusBadge status={m.membershipStatus} />
                          <StatusBadge status={m.paymentStatus} />
                          {m.remainingFee > 0 ? (
                            <Text style={styles.remFee}>
                              Due: {cur} {m.remainingFee.toLocaleString()}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    </AppCard>
                  </TouchableOpacity>
                );
              })
            )}
          </>
        ) : tab === 'templates' ? (
          <>
            <AppButton
              title="+ Add WhatsApp Template"
              variant="whatsapp"
              icon="add-circle-outline"
              onPress={openCreateTemplate}
            />
            {templates.map((t: any) => (
              <AppCard key={t.key}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.mName}>{t.name}</Text>
                    <Text style={styles.mSub}>
                      Key: {t.key} • {t.category?.replace('_', ' ').toUpperCase()}
                    </Text>
                  </View>
                  <StatusBadge
                    status={t.isDefault ? 'active' : 'info'}
                    label={t.isDefault ? 'DEFAULT' : 'CUSTOM'}
                  />
                </View>
                <Text style={styles.logMsg}>{t.bodyText}</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                  <AppButton
                    title="Edit"
                    variant="secondary"
                    compact
                    onPress={() => openEditTemplate(t)}
                    style={{ flex: 1 }}
                  />
                  {!t.isDefault ? (
                    <AppButton
                      title="Delete"
                      variant="danger"
                      compact
                      onPress={() => setDeleteTplTarget(t)}
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
              </AppCard>
            ))}
          </>
        ) : (
          logs.map((l) => (
            <AppCard key={l._id}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.mName}>
                    {l.memberName} ({l.memberCode})
                  </Text>
                  <Text style={styles.mSub}>
                    {l.recipientPhone || 'No number'} • {l.mode.replace('_', ' ')} •{' '}
                    {new Date(l.createdAt).toLocaleString()}
                  </Text>
                </View>
                <StatusBadge status={l.status} />
              </View>
              <Text style={styles.logMsg} numberOfLines={3}>
                {l.renderedMessage}
              </Text>
              {l.errorMessage ? (
                <Text style={{ color: COLORS.danger, fontSize: 11, marginTop: 4 }}>
                  {l.errorMessage}
                </Text>
              ) : null}
            </AppCard>
          ))
        )}
      </ScrollView>

      {/* Compose Template Modal */}
      <Modal visible={composeModal} animationType="slide" onRequestClose={() => setComposeModal(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={`Compose WhatsApp (${selectedIds.length})`}
            onBackPress={() => setComposeModal(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 50 }}>
            <Text style={styles.lbl}>SELECT TEMPLATE</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
              {templates.map((t) => (
                <TouchableOpacity
                  key={t.key}
                  onPress={() => setSelectedTemplateKey(t.key)}
                  style={[styles.chip, selectedTemplateKey === t.key && styles.chipActive]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      selectedTemplateKey === t.key && styles.chipTextActive,
                    ]}
                  >
                    {t.name}
                  </Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity
                onPress={() => setSelectedTemplateKey('custom')}
                style={[styles.chip, selectedTemplateKey === 'custom' && styles.chipActive]}
              >
                <Text
                  style={[
                    styles.chipText,
                    selectedTemplateKey === 'custom' && styles.chipTextActive,
                  ]}
                >
                  Custom Message
                </Text>
              </TouchableOpacity>
            </ScrollView>

            {selectedTemplateKey === 'general_announcement' || selectedTemplateKey === 'custom' ? (
              <AppInput
                label="Custom Message Text"
                value={customMessage}
                onChangeText={setCustomMessage}
                multiline
                placeholder="Supports {{name}}, {{amount}}, {{remaining_amount}}, {{expiry_date}}, {{gym_name}}"
                style={{ minHeight: 90, textAlignVertical: 'top' }}
              />
            ) : null}

            <AppCard style={{ marginBottom: 16 }}>
              <Text style={styles.lbl}>LIVE PREVIEW (FIRST SELECTED MEMBER)</Text>
              <Text style={styles.previewText}>{buildPreview()}</Text>
            </AppCard>

            {!stats.cloudApiConfigured ? (
              <Text style={styles.fallbackNotice}>
                Note: WhatsApp Business Cloud API credentials are not configured on the backend. Proceeding will generate Click-to-Chat WhatsApp links so you can tap to open WhatsApp with each pre-filled message (and will honestly log status as "opened_fallback", not "sent").
              </Text>
            ) : null}

            <AppButton
              title={
                stats.cloudApiConfigured
                  ? `Send to ${selectedIds.length} Members via Cloud API`
                  : `Prepare ${selectedIds.length} Click-to-Chat Links`
              }
              variant="whatsapp"
              icon="logo-whatsapp"
              onPress={() => setConfirmVisible(true)}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <ConfirmModal
        visible={confirmVisible}
        title="Confirm Bulk WhatsApp"
        message={`Proceed with personalized WhatsApp dispatch for ${selectedIds.length} selected member(s)?`}
        confirmLabel="Confirm Dispatch"
        loading={sending}
        onConfirm={executeBulkSend}
        onCancel={() => setConfirmVisible(false)}
      />

      {/* Create / Edit Template Modal */}
      <Modal
        visible={tplModal}
        animationType="slide"
        onRequestClose={() => !savingTpl && setTplModal(false)}
      >
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={editingTpl ? 'Edit WhatsApp Template' : 'Create WhatsApp Template'}
            onBackPress={() => !savingTpl && setTplModal(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 50 }} keyboardShouldPersistTaps="handled">
            {!editingTpl ? (
              <AppInput
                label="Template Key *"
                value={tplKey}
                onChangeText={setTplKey}
                autoCapitalize="none"
                placeholder="e.g., ramadan_offer"
              />
            ) : null}
            <AppInput
              label="Template Title *"
              value={tplName}
              onChangeText={setTplName}
              placeholder="e.g., Special Renewal Discount"
            />
            <Text style={styles.lbl}>CATEGORY</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
              {[
                { key: 'fee_reminder', label: 'Fee Reminder' },
                { key: 'expiry_reminder', label: 'Expiry Reminder' },
                { key: 'payment_confirmation', label: 'Payment Confirm' },
                { key: 'general_announcement', label: 'Announcement' },
                { key: 'custom', label: 'Custom' },
              ].map((cat) => (
                <TouchableOpacity
                  key={cat.key}
                  onPress={() => setTplCategory(cat.key)}
                  style={[styles.chip, tplCategory === cat.key && styles.chipActive]}
                >
                  <Text style={[styles.chipText, tplCategory === cat.key && styles.chipTextActive]}>
                    {cat.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <Text style={styles.lbl}>INSERT DYNAMIC PLACEHOLDER</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
              {['name', 'amount', 'remaining_amount', 'expiry_date', 'gym_name', 'custom_message'].map((ph) => (
                <TouchableOpacity
                  key={ph}
                  onPress={() => setTplBody((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}{{${ph}}}`)}
                  style={styles.chip}
                >
                  <Text style={styles.chipText}>{`{{${ph}}}`}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <AppInput
              label="Message Body *"
              value={tplBody}
              onChangeText={setTplBody}
              multiline
              style={{ minHeight: 110, textAlignVertical: 'top' }}
            />
            <AppInput
              label="Meta Cloud Template Name (optional)"
              value={tplMetaName}
              onChangeText={setTplMetaName}
              autoCapitalize="none"
              placeholder="e.g., gym_fee_reminder"
            />

            <AppCard style={{ marginBottom: 16 }}>
              <Text style={styles.lbl}>SAMPLE PREVIEW</Text>
              <Text style={styles.previewText}>{previewTemplateSample(tplBody)}</Text>
            </AppCard>

            <AppButton
              title={editingTpl ? 'Save Template Changes' : 'Create Template'}
              variant="whatsapp"
              loading={savingTpl}
              onPress={saveTemplate}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <ConfirmModal
        visible={Boolean(deleteTplTarget)}
        title="Delete WhatsApp Template?"
        message={`Delete custom template "${deleteTplTarget?.name}"? Existing sent logs will remain preserved.`}
        confirmLabel="Delete Template"
        danger
        loading={deletingTpl}
        onConfirm={confirmDeleteTemplate}
        onCancel={() => setDeleteTplTarget(null)}
      />

      {/* Click-to-Chat Fallback Drawer */}
      <Modal
        visible={fallbackModalVisible}
        animationType="slide"
        onRequestClose={() => setFallbackModalVisible(false)}
      >
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title="Open in WhatsApp (Fallback)"
            subtitle="Tap each member to send via installed WhatsApp app"
            onBackPress={() => setFallbackModalVisible(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, gap: 10 }}>
            {fallbackResults.map((item, idx) => (
              <AppCard key={idx}>
                <Text style={styles.mName}>
                  {item.memberName} ({item.memberCode})
                </Text>
                <Text style={styles.mSub}>WhatsApp: +{item.phone}</Text>
                <Text style={styles.logMsg}>{item.renderedMessage}</Text>
                <AppButton
                  title="Open WhatsApp Chat"
                  variant="whatsapp"
                  compact
                  icon="open-outline"
                  style={{ marginTop: 10 }}
                  onPress={() => Linking.openURL(item.clickToChatUrl)}
                />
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
  tabBtnActive: { backgroundColor: COLORS.whatsappBg, borderColor: COLORS.whatsapp },
  tabText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  tabTextActive: { color: COLORS.whatsapp },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 50 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.md },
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
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },
  chipActive: { backgroundColor: COLORS.whatsappBg, borderColor: COLORS.whatsapp },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.whatsapp },
  selectBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  selectAllBtn: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selectAllText: { color: COLORS.text, fontSize: 13, fontWeight: '700' },
  memberCard: { flexDirection: 'row', alignItems: 'center', padding: SPACING.md },
  memberCardChecked: { borderColor: COLORS.whatsapp, backgroundColor: '#0E1F14' },
  mName: { color: COLORS.text, fontSize: 15, fontWeight: '800' },
  mCode: { color: COLORS.textMuted, fontSize: 12, fontWeight: '600' },
  mSub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 2 },
  mBadges: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8, flexWrap: 'wrap' },
  remFee: { color: COLORS.warning, fontSize: 12, fontWeight: '800' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  logMsg: { color: COLORS.textSecondary, fontSize: 12, marginTop: 8, lineHeight: 17 },
  lbl: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 8 },
  previewText: { color: COLORS.text, fontSize: 13, lineHeight: 20 },
  fallbackNotice: {
    color: COLORS.warning,
    backgroundColor: COLORS.warningBg,
    padding: 12,
    borderRadius: RADIUS.md,
    fontSize: 12,
    marginBottom: 14,
    lineHeight: 18,
  },
});

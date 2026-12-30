import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../api/client';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';
import { AiMessageItem, AiStatusData } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  apiPrefix: '/admin/ai' | '/member/ai';
  title: string;
  welcomeText: string;
}

export const AiChatView: React.FC<Props> = ({ apiPrefix, title, welcomeText }) => {
  const [status, setStatus] = useState<AiStatusData | null>(null);
  const [messages, setMessages] = useState<AiMessageItem[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef<ScrollView>(null);

  const loadHistory = useCallback(async () => {
    try {
      setError('');
      const res = await api.get(`${apiPrefix}/history`);
      const data = res.data.data;
      setMessages(data.messages || []);
      setStatus(data.status || null);
      setSuggestions(data.suggestions || []);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [apiPrefix]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    const t = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 100);
    return () => clearTimeout(t);
  }, [messages.length, sending]);

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || sending) return;

    setError('');
    setSending(true);
    if (!textOverride) setInput('');

    const tempUserMsg: AiMessageItem = {
      _id: `temp_${Date.now()}`,
      sender: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    try {
      const res = await api.post(`${apiPrefix}/chat`, { message: text });
      const { userMessage, assistantMessage } = res.data.data;
      setMessages((prev) => [
        ...prev.filter((m) => m._id !== tempUserMsg._id),
        userMessage,
        assistantMessage,
      ]);
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m._id !== tempUserMsg._id));
      if (!textOverride) setInput(text);
      setError(extractApiError(err));
    } finally {
      setSending(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await api.delete(`${apiPrefix}/history`);
      setMessages([]);
      setConfirmClear(false);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setClearing(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
    >
      {/* Status & Actions strip */}
      <View style={styles.statusBar}>
        <View style={styles.statusLeft}>
          <Ionicons
            name={status?.configured ? 'sparkles' : 'warning-outline'}
            size={15}
            color={status?.configured ? COLORS.primaryBright : COLORS.warning}
          />
          <Text style={styles.statusText}>
            {status?.configured
              ? `Live Firestore Read-Only • ${String(status.provider || '').toUpperCase()}`
              : 'AI Provider API Key Required'}
          </Text>
        </View>
        {messages.length > 0 ? (
          <TouchableOpacity
            onPress={() => setConfirmClear(true)}
            style={styles.clearBtn}
            disabled={clearing || sending}
          >
            <Ionicons name="trash-outline" size={14} color={COLORS.textSecondary} />
            <Text style={styles.clearText}>Clear</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {status && !status.configured ? (
        <View style={styles.setupBanner}>
          <Text style={styles.setupTitle}>External AI Credentials Not Configured</Text>
          <Text style={styles.setupBody}>
            Set GEMINI_API_KEY, OPENAI_API_KEY, or GROQ_API_KEY in your backend Vercel environment variables to enable live natural-language responses.
          </Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle" size={16} color={COLORS.danger} />
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity onPress={() => setError('')}>
            <Ionicons name="close" size={16} color={COLORS.textMuted} />
          </TouchableOpacity>
        </View>
      ) : null}

      <ScrollView
        ref={scrollRef}
        style={styles.chatArea}
        contentContainerStyle={styles.chatContent}
        keyboardShouldPersistTaps="handled"
      >
        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator color={COLORS.primaryBright} size="large" />
            <Text style={styles.loadingText}>Loading {title}...</Text>
          </View>
        ) : messages.length === 0 ? (
          <View style={styles.emptyWrap}>
            <View style={styles.aiHeroIcon}>
              <Ionicons name="sparkles" size={26} color={COLORS.primaryBright} />
            </View>
            <Text style={styles.emptyTitle}>{title}</Text>
            <Text style={styles.emptySub}>{welcomeText}</Text>

            <Text style={styles.suggestHeading}>Suggested Questions</Text>
            <View style={styles.suggestWrap}>
              {suggestions.map((q) => (
                <TouchableOpacity
                  key={q}
                  style={styles.suggestChip}
                  onPress={() => sendMessage(q)}
                  disabled={sending}
                >
                  <Ionicons name="chatbubble-ellipses-outline" size={13} color={COLORS.primaryBright} />
                  <Text style={styles.suggestText}>{q}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : (
          <>
            {messages.map((m) => {
              const isUser = m.sender === 'user';
              return (
                <View
                  key={m._id}
                  style={[styles.bubbleRow, isUser ? styles.rowRight : styles.rowLeft]}
                >
                  <View style={[styles.bubble, isUser ? styles.userBubble : styles.aiBubble]}>
                    <Text style={[styles.msgText, isUser && styles.userMsgText]}>{m.content}</Text>
                    {!isUser && Array.isArray(m.toolsUsed) && m.toolsUsed.length > 0 ? (
                      <View style={styles.toolsRow}>
                        {m.toolsUsed.map((t) => (
                          <View key={t} style={styles.toolTag}>
                            <Text style={styles.toolTagText}>{t}</Text>
                          </View>
                        ))}
                      </View>
                    ) : null}
                    <Text style={styles.timeText}>
                      {new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>
                </View>
              );
            })}
            {sending ? (
              <View style={[styles.bubbleRow, styles.rowLeft]}>
                <View style={[styles.bubble, styles.aiBubble, styles.thinkingBubble]}>
                  <ActivityIndicator size="small" color={COLORS.primaryBright} />
                  <Text style={styles.thinkingText}>Analyzing live Firestore data...</Text>
                </View>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Quick horizontal suggestions when conversation already exists */}
      {messages.length > 0 && suggestions.length > 0 ? (
        <View style={styles.quickChipsContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.quickChipsScroll}
            contentContainerStyle={styles.quickChipsBar}
            keyboardShouldPersistTaps="handled"
          >
            {suggestions.map((q) => (
              <TouchableOpacity
                key={q}
                style={styles.miniChip}
                onPress={() => sendMessage(q)}
                disabled={sending}
                activeOpacity={0.75}
              >
                <Text style={styles.miniChipText} numberOfLines={1}>
                  {q}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={styles.composer}>
        <TextInput
          value={input}
          onChangeText={setInput}
          placeholder="Ask about memberships, attendance, plans..."
          placeholderTextColor={COLORS.textMuted}
          style={styles.input}
          multiline
          maxLength={1500}
          editable={!sending}
        />
        <TouchableOpacity
          onPress={() => sendMessage()}
          disabled={sending || !input.trim()}
          style={[
            styles.sendBtn,
            (sending || !input.trim()) && styles.sendBtnDisabled,
          ]}
        >
          {sending ? (
            <ActivityIndicator size="small" color="#041208" />
          ) : (
            <Ionicons name="send" size={18} color="#041208" />
          )}
        </TouchableOpacity>
      </View>

      <ConfirmModal
        visible={confirmClear}
        title="Clear Conversation?"
        message="This will permanently delete your AI chat history for this view."
        confirmLabel="Clear History"
        danger
        loading={clearing}
        onConfirm={handleClear}
        onCancel={() => setConfirmClear(false)}
      />
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.bg },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 8,
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 },
  statusText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700' },
  clearBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
  },
  clearText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700' },
  setupBanner: {
    margin: SPACING.md,
    marginBottom: 0,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.warningBg,
    borderWidth: 1,
    borderColor: COLORS.warning,
  },
  setupTitle: { color: COLORS.warning, fontSize: 13, fontWeight: '800' },
  setupBody: { color: COLORS.textSecondary, fontSize: 12, marginTop: 4, lineHeight: 17 },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    margin: SPACING.md,
    marginBottom: 0,
    padding: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.dangerBg,
    borderWidth: 1,
    borderColor: COLORS.danger,
  },
  errorText: { flex: 1, color: COLORS.text, fontSize: 12, fontWeight: '600' },
  chatArea: { flex: 1, minHeight: 0 },
  chatContent: { padding: SPACING.lg, gap: 12, flexGrow: 1, justifyContent: 'flex-start' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60, gap: 10 },
  loadingText: { color: COLORS.textSecondary, fontSize: 13 },
  emptyWrap: { alignItems: 'center', paddingVertical: 18 },
  aiHeroIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.primaryDim,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: { color: COLORS.text, fontSize: 19, fontWeight: '900', textAlign: 'center' },
  emptySub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
    maxWidth: 340,
  },
  suggestHeading: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: 22,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  suggestWrap: { width: '100%', gap: 8 },
  suggestChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  suggestText: { color: COLORS.text, fontSize: 13, fontWeight: '600', flex: 1 },
  bubbleRow: { flexDirection: 'row' },
  rowRight: { justifyContent: 'flex-end' },
  rowLeft: { justifyContent: 'flex-start' },
  bubble: {
    maxWidth: '86%',
    borderRadius: RADIUS.md,
    padding: 12,
  },
  userBubble: {
    backgroundColor: COLORS.primaryDim,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  aiBubble: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  msgText: { color: COLORS.text, fontSize: 14, lineHeight: 20 },
  userMsgText: { fontWeight: '600' },
  toolsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 8 },
  toolTag: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  toolTagText: { color: COLORS.primaryBright, fontSize: 10, fontWeight: '700' },
  timeText: { color: COLORS.textMuted, fontSize: 10, marginTop: 5, alignSelf: 'flex-end' },
  thinkingBubble: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  thinkingText: { color: COLORS.textSecondary, fontSize: 13, fontStyle: 'italic' },
  quickChipsContainer: {
    flexGrow: 0,
    flexShrink: 0,
    backgroundColor: COLORS.bg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  quickChipsScroll: {
    flexGrow: 0,
    flexShrink: 0,
  },
  quickChipsBar: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    gap: 8,
    alignItems: 'center',
  },
  miniChip: {
    alignSelf: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
    maxWidth: 240,
  },
  miniChipText: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: SPACING.md,
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.text,
    fontSize: 14,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.primaryBright,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
});

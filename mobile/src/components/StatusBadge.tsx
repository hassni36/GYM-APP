import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { COLORS, RADIUS } from '../theme/tokens';

interface Props {
  status: string;
  label?: string;
}

export const StatusBadge: React.FC<Props> = ({ status, label }) => {
  const s = (status || '').toLowerCase();
  let bg = COLORS.surfaceHighlight;
  let color = COLORS.textSecondary;

  if (['active', 'paid', 'present', 'delivered', 'read', 'approved', 'sent'].includes(s)) {
    bg = COLORS.successBg;
    color = COLORS.primaryBright;
  } else if (['partially_paid', 'expiring_soon', 'pending', 'opened_fallback', 'queued'].includes(s)) {
    bg = COLORS.warningBg;
    color = COLORS.warning;
  } else if (['expired', 'unpaid', 'overdue', 'inactive', 'failed', 'rejected', 'cancelled'].includes(s)) {
    bg = COLORS.dangerBg;
    color = COLORS.danger;
  } else if (['info', 'cloud_api', 'frozen'].includes(s)) {
    bg = COLORS.infoBg;
    color = COLORS.info;
  }

  const text = label || status.replace(/_/g, ' ').toUpperCase();

  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      <Text style={[styles.text, { color }]}>{text}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
});

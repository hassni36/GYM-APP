import React from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  ActivityIndicator,
  ViewStyle,
  StyleProp,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';

interface Props {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'whatsapp' | 'ghost';
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export const AppButton: React.FC<Props> = ({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  style,
  compact = false,
}) => {
  const isDisabled = disabled || loading;
  const bgMap = {
    primary: COLORS.primary,
    secondary: COLORS.surfaceHighlight,
    danger: COLORS.danger,
    whatsapp: COLORS.whatsapp,
    ghost: 'transparent',
  };
  const textColor =
    variant === 'primary' || variant === 'whatsapp'
      ? '#041208'
      : variant === 'danger'
      ? COLORS.white
      : COLORS.text;

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={isDisabled}
      activeOpacity={0.82}
      style={[
        styles.btn,
        compact && styles.compact,
        { backgroundColor: bgMap[variant] },
        variant === 'ghost' && styles.ghostBorder,
        variant === 'secondary' && styles.secondaryBorder,
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} size="small" />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={compact ? 16 : 18} color={textColor} style={{ marginRight: 6 }} />}
          <Text style={[styles.text, compact && styles.compactText, { color: textColor }]}>{title}</Text>
        </>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
  },
  compact: {
    paddingVertical: 8,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
  },
  ghostBorder: {
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBorder: {
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  disabled: {
    opacity: 0.55,
  },
  text: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  compactText: {
    fontSize: 13,
  },
});

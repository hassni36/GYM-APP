import React from 'react';
import { View, StyleSheet } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';

export const SkeletonLoader: React.FC<{ count?: number }> = ({ count = 4 }) => {
  return (
    <View style={{ gap: SPACING.md }}>
      {Array.from({ length: count }).map((_, idx) => (
        <View key={idx} style={styles.card}>
          <View style={[styles.bar, { width: '55%', height: 16 }]} />
          <View style={[styles.bar, { width: '85%', height: 12, marginTop: 10 }]} />
          <View style={[styles.bar, { width: '40%', height: 12, marginTop: 8 }]} />
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  bar: {
    backgroundColor: COLORS.surfaceHighlight,
    borderRadius: 6,
  },
});

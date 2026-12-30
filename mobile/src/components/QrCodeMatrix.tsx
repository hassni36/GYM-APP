import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import QRCode from 'qrcode';
import { COLORS, RADIUS } from '../theme/tokens';

interface Props {
  value: string;
  size?: number;
}

export const QrCodeMatrix: React.FC<Props> = ({ value, size = 164 }) => {
  const matrix = useMemo(() => {
    if (!value) return null;
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.modules.get(r, c)) {
            cells.push({ x: c, y: r });
          }
        }
      }
      return { count, cells };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) {
    return (
      <View style={[styles.fallback, { width: size, height: size }]}>
        <Text style={styles.fallbackText}>QR Unavailable</Text>
      </View>
    );
  }

  const paddingModules = 2;
  const viewBoxSize = matrix.count + paddingModules * 2;

  return (
    <View style={[styles.frame, { width: size + 12, height: size + 12 }]}>
      <Svg
        width={size}
        height={size}
        viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      >
        <Rect x={0} y={0} width={viewBoxSize} height={viewBoxSize} fill="#FFFFFF" />
        {matrix.cells.map((cell, idx) => (
          <Rect
            key={idx}
            x={cell.x + paddingModules}
            y={cell.y + paddingModules}
            width={1}
            height={1}
            fill="#090B0E"
          />
        ))}
      </Svg>
    </View>
  );
};

const styles = StyleSheet.create({
  frame: {
    backgroundColor: '#FFFFFF',
    padding: 6,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: COLORS.primary,
  },
  fallback: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackText: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
});

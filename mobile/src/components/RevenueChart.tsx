import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect, Text as SvgText } from 'react-native-svg';
import { COLORS, SPACING } from '../theme/tokens';

interface Point {
  label: string;
  amount: number;
}

export const RevenueChart: React.FC<{ data: Point[]; currency?: string }> = ({
  data,
  currency = 'Rs.',
}) => {
  const maxVal = Math.max(1, ...data.map((d) => d.amount));
  const chartHeight = 130;
  const barWidth = 30;
  const gap = 22;
  const svgWidth = Math.max(280, data.length * (barWidth + gap));

  return (
    <View style={styles.wrap}>
      <Svg width="100%" height={chartHeight + 34} viewBox={`0 0 ${svgWidth} ${chartHeight + 34}`}>
        {data.map((item, idx) => {
          const barH = Math.max(6, Math.round((item.amount / maxVal) * (chartHeight - 24)));
          const x = idx * (barWidth + gap) + 12;
          const y = chartHeight - barH;
          const kLabel =
            item.amount >= 1000 ? `${(item.amount / 1000).toFixed(1)}k` : String(item.amount);

          return (
            <React.Fragment key={item.label}>
              <SvgText
                x={x + barWidth / 2}
                y={y - 6}
                fill={COLORS.textSecondary}
                fontSize="10"
                fontWeight="600"
                textAnchor="middle"
              >
                {kLabel}
              </SvgText>
              <Rect
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={6}
                fill={idx === data.length - 1 ? COLORS.primaryBright : COLORS.primary}
              />
              <SvgText
                x={x + barWidth / 2}
                y={chartHeight + 18}
                fill={COLORS.textSecondary}
                fontSize="11"
                fontWeight="600"
                textAnchor="middle"
              >
                {item.label}
              </SvgText>
            </React.Fragment>
          );
        })}
      </Svg>
      <Text style={styles.caption}>6-Month Revenue Trend ({currency})</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    marginTop: SPACING.sm,
  },
  caption: {
    color: COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 4,
  },
});

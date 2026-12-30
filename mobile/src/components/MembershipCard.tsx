import React from 'react';
import { View, Text, Image, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';
import { StatusBadge } from './StatusBadge';
import { QrCodeMatrix } from './QrCodeMatrix';
import { WalletData, QrCredentialData } from '../types';

interface Props {
  wallet: WalletData;
  qr?: QrCredentialData | null;
  secondsLeft?: number;
  refreshingQr?: boolean;
  onRefreshQr?: () => void;
  onExpandQr?: () => void;
  compact?: boolean;
}

export const MembershipCard: React.FC<Props> = ({
  wallet,
  qr,
  secondsLeft,
  refreshingQr = false,
  onRefreshQr,
  onExpandQr,
  compact = false,
}) => {
  const { card, membership } = wallet;
  const initials = (card.fullName || 'IG')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  const isFrozen = card.walletStatus === 'FROZEN';
  const isActive = card.walletStatus === 'ACTIVE';

  return (
    <View
      style={[
        styles.card,
        isFrozen && styles.cardFrozen,
        isActive && styles.cardActive,
      ]}
    >
      {/* Top Fitness Freak accent bar */}
      <View style={[styles.topStrip, isFrozen && { backgroundColor: COLORS.info }]} />

      <View style={styles.headerRow}>
        <View style={styles.brandGroup}>
          {card.logoUrl ? (
            <Image source={{ uri: card.logoUrl }} style={styles.logoImg} />
          ) : (
            <View style={styles.logoBadge}>
              <Ionicons name="barbell" size={16} color="#041208" />
            </View>
          )}
          <View>
            <Text style={styles.brandName}>{card.brandName || 'FITNESS FREAK'}</Text>
            <Text style={styles.passLabel}>DIGITAL MEMBERSHIP CARD</Text>
          </View>
        </View>
        <StatusBadge status={card.walletStatus} />
      </View>

      <View style={styles.bodyRow}>
        <View style={styles.memberColumn}>
          <View style={styles.identityRow}>
            <View style={styles.avatar}>
              {card.profilePicture ? (
                <Image source={{ uri: card.profilePicture }} style={styles.avatarImg} />
              ) : (
                <Text style={styles.avatarInitials}>{initials}</Text>
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.memberName} numberOfLines={2}>
                {card.fullName}
              </Text>
              <Text style={styles.memberCode}>{card.memberCode}</Text>
            </View>
          </View>

          <View style={styles.planBox}>
            <Text style={styles.metaLabel}>ACTIVE PLAN</Text>
            <Text style={styles.planName} numberOfLines={1}>
              {card.packageName || 'No Active Package'}
            </Text>
          </View>

          <View style={styles.statsMiniRow}>
            <View style={styles.miniCell}>
              <Text style={styles.metaLabel}>
                {isFrozen ? 'PRESERVED DAYS' : 'DAYS LEFT'}
              </Text>
              <Text
                style={[
                  styles.metaVal,
                  isActive && { color: COLORS.primaryBright },
                  isFrozen && { color: COLORS.info },
                ]}
              >
                {card.remainingDays} Days
              </Text>
            </View>
            <View style={styles.miniCell}>
              <Text style={styles.metaLabel}>
                {isFrozen ? 'STATUS' : 'EXPIRES'}
              </Text>
              <Text style={styles.metaVal} numberOfLines={1}>
                {isFrozen
                  ? 'PAUSED'
                  : card.expiryDate
                  ? new Date(card.expiryDate).toLocaleDateString()
                  : 'N/A'}
              </Text>
            </View>
          </View>
        </View>

        {qr?.token && !compact ? (
          <View style={styles.qrColumn}>
            <TouchableOpacity
              activeOpacity={onExpandQr ? 0.8 : 1}
              onPress={onExpandQr}
              disabled={!onExpandQr}
            >
              <QrCodeMatrix value={qr.token} size={116} />
            </TouchableOpacity>
            {typeof secondsLeft === 'number' ? (
              <Text style={styles.qrTimer}>
                {secondsLeft > 0 ? `Refreshes in ${secondsLeft}s` : 'Refreshing QR...'}
              </Text>
            ) : null}
            {onRefreshQr ? (
              <TouchableOpacity
                onPress={onRefreshQr}
                disabled={refreshingQr}
                style={styles.refreshChip}
              >
                <Ionicons name="refresh" size={12} color={COLORS.primaryBright} />
                <Text style={styles.refreshText}>
                  {refreshingQr ? 'Updating' : 'Refresh QR'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>

      {isFrozen && membership?.frozenAt ? (
        <View style={styles.freezeNotice}>
          <Ionicons name="snow-outline" size={15} color={COLORS.info} />
          <Text style={styles.freezeNoticeText}>
            Membership frozen on {new Date(membership.frozenAt).toLocaleDateString()} — remaining days preserved; QR check-in paused until unfrozen.
          </Text>
        </View>
      ) : null}

      <View style={styles.footerStrip}>
        <Text style={styles.footerItem}>
          Start: {card.startDate ? new Date(card.startDate).toLocaleDateString() : 'N/A'}
        </Text>
        <Text style={styles.footerItem}>
          Joined: {wallet.member.joinDate ? new Date(wallet.member.joinDate).toLocaleDateString() : 'N/A'}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#0E141B',
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  cardActive: {
    borderColor: COLORS.primary,
  },
  cardFrozen: {
    borderColor: COLORS.info,
  },
  topStrip: {
    height: 4,
    backgroundColor: COLORS.primaryBright,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
  },
  brandGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 8,
  },
  logoImg: {
    width: 32,
    height: 32,
    borderRadius: 8,
  },
  logoBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: COLORS.primaryBright,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandName: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  passLabel: {
    color: COLORS.primaryBright,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  bodyRow: {
    flexDirection: 'row',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.sm,
    gap: 12,
    alignItems: 'center',
  },
  memberColumn: {
    flex: 1,
    gap: 10,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.primaryDim,
    borderWidth: 1.5,
    borderColor: COLORS.primaryBright,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: {
    width: '100%',
    height: '100%',
  },
  avatarInitials: {
    color: COLORS.primaryBright,
    fontSize: 16,
    fontWeight: '900',
  },
  memberName: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: '900',
  },
  memberCode: {
    color: COLORS.primaryBright,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
    letterSpacing: 0.5,
  },
  planBox: {
    backgroundColor: '#151D26',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#232F3D',
  },
  metaLabel: {
    color: COLORS.textMuted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  planName: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '800',
    marginTop: 2,
  },
  statsMiniRow: {
    flexDirection: 'row',
    gap: 8,
  },
  miniCell: {
    flex: 1,
    backgroundColor: '#151D26',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: '#232F3D',
  },
  metaVal: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '800',
    marginTop: 2,
  },
  qrColumn: {
    alignItems: 'center',
    gap: 5,
  },
  qrTimer: {
    color: COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '700',
  },
  refreshChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.primaryDim,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  refreshText: {
    color: COLORS.primaryBright,
    fontSize: 11,
    fontWeight: '700',
  },
  freezeNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginHorizontal: SPACING.lg,
    marginTop: 4,
    marginBottom: 8,
    padding: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.infoBg,
    borderWidth: 1,
    borderColor: COLORS.info,
  },
  freezeNoticeText: {
    flex: 1,
    color: COLORS.textSecondary,
    fontSize: 11,
    lineHeight: 16,
  },
  footerStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#1E2833',
    backgroundColor: '#0B1016',
    marginTop: 6,
  },
  footerItem: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
});

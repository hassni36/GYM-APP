import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions, BarcodeScanningResult } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { StatusBadge } from '../../components/StatusBadge';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

interface ScanOutcome {
  ok: boolean;
  reason?: string;
  message: string;
  member?: {
    _id: string;
    memberCode: string;
    fullName: string;
  } | null;
  membership?: {
    packageName: string;
    status: string;
    remainingDays: number;
  } | null;
  scannedAt: string;
}

export const AdminQrScannerScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const [permission, requestPermission] = useCameraPermissions();
  const [verifying, setVerifying] = useState(false);
  const [scannerPaused, setScannerPaused] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [todayStats, setTodayStats] = useState({
    todayCount: 0,
    qrTodayCount: 0,
    invalidScanCount: 0,
  });
  const [recentInvalid, setRecentInvalid] = useState<any[]>([]);
  const scanLockRef = useRef(false);

  const loadStats = useCallback(async () => {
    try {
      const res = await api.get('/admin/attendance', {
        params: { date: new Date().toISOString().slice(0, 10) },
      });
      const d = res.data.data || {};
      setTodayStats({
        todayCount: d.todayCount || 0,
        qrTodayCount: d.qrTodayCount || 0,
        invalidScanCount: d.invalidScanCount || 0,
      });
      setRecentInvalid(d.recentInvalidScans || []);
    } catch {
      // Non-blocking
    }
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  const submitQrToken = async (rawToken: string) => {
    const token = rawToken.trim();
    if (!token || scanLockRef.current) return;
    scanLockRef.current = true;
    setVerifying(true);
    setScannerPaused(true);

    try {
      const res = await api.post('/admin/attendance/qr-checkin', { token });
      const data = res.data.data;
      setOutcome({
        ok: true,
        reason: 'verified',
        message: res.data.message || 'QR Check-in Verified & Attendance Recorded',
        member: data.member,
        membership: data.membership,
        scannedAt: new Date().toLocaleTimeString(),
      });
      await loadStats();
    } catch (err: any) {
      const respData = err?.response?.data;
      const details = respData?.details || {};
      setOutcome({
        ok: false,
        reason: details.reason || 'rejected',
        message: extractApiError(err),
        member: details.member || null,
        membership: details.membership || null,
        scannedAt: new Date().toLocaleTimeString(),
      });
      await loadStats();
    } finally {
      setVerifying(false);
    }
  };

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    if (scannerPaused || verifying || scanLockRef.current) return;
    if (result?.data) {
      submitQrToken(result.data);
    }
  };

  const resumeScanning = () => {
    scanLockRef.current = false;
    setScannerPaused(false);
    setOutcome(null);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Smart QR Check-In"
        subtitle="Scan Member Digital Membership Card"
        onMenuPress={onOpenMenu}
      />

      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Live Today QR Stats */}
        <View style={styles.kpiRow}>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiVal}>{todayStats.qrTodayCount}</Text>
            <Text style={styles.kpiLbl}>QR Check-ins</Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={styles.kpiVal}>{todayStats.todayCount}</Text>
            <Text style={styles.kpiLbl}>Total Today</Text>
          </View>
          <View style={styles.kpiTile}>
            <Text style={[styles.kpiVal, todayStats.invalidScanCount > 0 && { color: COLORS.danger }]}>
              {todayStats.invalidScanCount}
            </Text>
            <Text style={styles.kpiLbl}>Rejected Scans</Text>
          </View>
        </View>

        {/* Camera Scanner Card */}
        <AppCard style={{ padding: 0, overflow: 'hidden' }}>
          {!permission ? (
            <View style={styles.permBox}>
              <ActivityIndicator color={COLORS.primaryBright} />
              <Text style={styles.sub}>Checking camera permission...</Text>
            </View>
          ) : !permission.granted ? (
            <View style={styles.permBox}>
              <Ionicons name="camera-outline" size={38} color={COLORS.primaryBright} />
              <Text style={styles.permTitle}>Camera Permission Required</Text>
              <Text style={styles.sub}>
                Allow camera access so gym staff can scan member Digital Membership QR passes.
              </Text>
              <AppButton
                title="Grant Camera Access"
                onPress={requestPermission}
                style={{ marginTop: 12 }}
              />
            </View>
          ) : (
            <View style={styles.cameraContainer}>
              <CameraView
                style={styles.camera}
                facing="back"
                enableTorch={torchOn}
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={scannerPaused ? undefined : handleBarcodeScanned}
              />
              <View style={styles.reticleOverlay}>
                <View style={styles.reticleFrame} />
                <Text style={styles.reticleLabel}>
                  {verifying
                    ? 'Verifying QR signature with server...'
                    : scannerPaused
                    ? 'Scanner paused after check-in'
                    : 'Align member QR pass inside the green frame'}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setTorchOn((v) => !v)}
                style={styles.torchBtn}
              >
                <Ionicons
                  name={torchOn ? 'flash' : 'flash-outline'}
                  size={18}
                  color={torchOn ? '#041208' : COLORS.text}
                />
              </TouchableOpacity>
            </View>
          )}
        </AppCard>

        {/* Verification Outcome Card */}
        {outcome ? (
          <AppCard
            style={[
              styles.outcomeCard,
              outcome.ok ? styles.outcomeSuccess : styles.outcomeFail,
            ]}
          >
            <View style={styles.rowBetween}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                <Ionicons
                  name={outcome.ok ? 'checkmark-circle' : 'close-circle'}
                  size={24}
                  color={outcome.ok ? COLORS.primaryBright : COLORS.danger}
                />
                <Text style={styles.outcomeTitle}>
                  {outcome.ok ? 'Check-In Approved' : 'Check-In Rejected'}
                </Text>
              </View>
              <StatusBadge status={outcome.ok ? 'present' : 'rejected'} label={outcome.reason?.toUpperCase()} />
            </View>

            <Text style={styles.outcomeMsg}>{outcome.message}</Text>

            {outcome.member ? (
              <Text style={styles.sub}>
                Member: {outcome.member.fullName} ({outcome.member.memberCode})
              </Text>
            ) : null}
            {outcome.membership ? (
              <Text style={styles.sub}>
                Plan: {outcome.membership.packageName} • {outcome.membership.remainingDays} days left
              </Text>
            ) : null}
            <Text style={styles.meta}>Verified at {outcome.scannedAt}</Text>

            <AppButton
              title="Scan Next Member"
              onPress={resumeScanning}
              style={{ marginTop: 12 }}
            />
          </AppCard>
        ) : null}

        {/* Manual Token Verification Fallback */}
        <AppCard>
          <Text style={styles.sectionTitle}>Manual Token Check-In (Fallback)</Text>
          <Text style={styles.sub}>
            Paste a signed member QR token to verify if the camera cannot focus.
          </Text>
          <TextInput
            value={manualToken}
            onChangeText={setManualToken}
            placeholder="Paste QR token..."
            placeholderTextColor={COLORS.textMuted}
            style={styles.tokenInput}
          />
          <AppButton
            title="Verify & Mark Attendance"
            variant="secondary"
            loading={verifying}
            disabled={!manualToken.trim() || verifying}
            onPress={() => {
              scanLockRef.current = false;
              submitQrToken(manualToken).then(() => setManualToken(''));
            }}
          />
        </AppCard>

        {/* Recent Rejected / Invalid Scans */}
        <AppCard>
          <Text style={styles.sectionTitle}>
            Today's Rejected QR Attempts ({recentInvalid.length})
          </Text>
          {recentInvalid.length === 0 ? (
            <Text style={styles.sub}>No rejected QR scans today.</Text>
          ) : (
            recentInvalid.map((log) => (
              <View key={log._id} style={styles.logRow}>
                <View style={styles.rowBetween}>
                  <Text style={styles.logName}>
                    {log.memberName || log.memberCode || 'Unknown Token'}
                  </Text>
                  <StatusBadge status="rejected" label={String(log.reason || 'invalid').replace(/_/g, ' ')} />
                </View>
                <Text style={styles.sub}>{log.message}</Text>
                <Text style={styles.meta}>
                  {new Date(log.createdAt).toLocaleTimeString()}
                </Text>
              </View>
            ))
          )}
        </AppCard>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiTile: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    padding: 12,
    alignItems: 'center',
  },
  kpiVal: { color: COLORS.primaryBright, fontSize: 22, fontWeight: '900' },
  kpiLbl: { color: COLORS.textSecondary, fontSize: 11, fontWeight: '700', marginTop: 2 },
  permBox: { padding: 24, alignItems: 'center', gap: 8 },
  permTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800' },
  cameraContainer: { height: 290, width: '100%', position: 'relative', backgroundColor: '#000' },
  camera: { flex: 1 },
  reticleOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.22)',
    gap: 12,
  },
  reticleFrame: {
    width: 190,
    height: 190,
    borderWidth: 2.5,
    borderColor: COLORS.primaryBright,
    borderRadius: RADIUS.lg,
    backgroundColor: 'transparent',
  },
  reticleLabel: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '700',
    backgroundColor: 'rgba(9,11,14,0.8)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
  },
  torchBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(18,22,28,0.85)',
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outcomeCard: { borderWidth: 1.5 },
  outcomeSuccess: { borderColor: COLORS.primaryBright, backgroundColor: '#0B1D12' },
  outcomeFail: { borderColor: COLORS.danger, backgroundColor: '#220D10' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  outcomeTitle: { color: COLORS.text, fontSize: 16, fontWeight: '900' },
  outcomeMsg: { color: COLORS.text, fontSize: 13, marginTop: 8, lineHeight: 19 },
  sectionTitle: { color: COLORS.text, fontSize: 15, fontWeight: '800', marginBottom: 6 },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 3 },
  meta: { color: COLORS.textMuted, fontSize: 11, marginTop: 4 },
  tokenInput: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.text,
    fontSize: 12,
    marginVertical: 10,
  },
  logRow: {
    paddingTop: 10,
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  logName: { color: COLORS.text, fontSize: 13, fontWeight: '800' },
});

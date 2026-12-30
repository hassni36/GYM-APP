import React, { useState } from 'react';
import {
  View,
  Text,
  Image,
  TouchableOpacity,
  StyleSheet,
  Modal,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { COLORS, RADIUS, SPACING } from '../theme/tokens';
import { AdminDashboardScreen, AdminRouteKey } from '../screens/admin/AdminDashboardScreen';
import { AdminMembersScreen } from '../screens/admin/AdminMembersScreen';
import { AdminMemberDetailScreen } from '../screens/admin/AdminMemberDetailScreen';
import { AdminMembershipsScreen } from '../screens/admin/AdminMembershipsScreen';
import { AdminPaymentsScreen } from '../screens/admin/AdminPaymentsScreen';
import { AdminAttendanceScreen } from '../screens/admin/AdminAttendanceScreen';
import { AdminQrScannerScreen } from '../screens/admin/AdminQrScannerScreen';
import { AdminAiAssistantScreen } from '../screens/admin/AdminAiAssistantScreen';
import { AdminWorkoutPlansScreen } from '../screens/admin/AdminWorkoutPlansScreen';
import { AdminDietPlansScreen } from '../screens/admin/AdminDietPlansScreen';
import { AdminWhatsAppScreen } from '../screens/admin/AdminWhatsAppScreen';
import { AdminNotificationsScreen } from '../screens/admin/AdminNotificationsScreen';
import { AdminReportsScreen } from '../screens/admin/AdminReportsScreen';
import { AdminAuditLogsScreen } from '../screens/admin/AdminAuditLogsScreen';
import { AdminSettingsScreen } from '../screens/admin/AdminSettingsScreen';

const NAV_ITEMS: Array<{ key: AdminRouteKey; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { key: 'dashboard', label: 'Dashboard', icon: 'grid-outline' },
  { key: 'members', label: 'Members', icon: 'people-outline' },
  { key: 'memberships', label: 'Memberships', icon: 'card-outline' },
  { key: 'payments', label: 'Payments & Fees', icon: 'cash-outline' },
  { key: 'attendance', label: 'Attendance', icon: 'checkmark-done-outline' },
  { key: 'qrScanner', label: 'Smart QR Scanner', icon: 'qr-code-outline' },
  { key: 'aiAssistant', label: 'AI Business Assistant', icon: 'sparkles-outline' },
  { key: 'workouts', label: 'Workout Plans', icon: 'barbell-outline' },
  { key: 'diets', label: 'Diet Plans', icon: 'nutrition-outline' },
  { key: 'whatsapp', label: 'WhatsApp Messaging', icon: 'logo-whatsapp' },
  { key: 'notifications', label: 'Notifications', icon: 'notifications-outline' },
  { key: 'reports', label: 'Reports & Export', icon: 'document-text-outline' },
  { key: 'auditLogs', label: 'Audit Logs', icon: 'shield-checkmark-outline' },
  { key: 'settings', label: 'Gym Settings', icon: 'settings-outline' },
];

export const AdminNavigator: React.FC = () => {
  const { user, publicConfig, logout } = useAuth();
  const { width } = useWindowDimensions();
  const isWideTablet = width >= 820;

  const [activeRoute, setActiveRoute] = useState<AdminRouteKey>('dashboard');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const navigate = (route: AdminRouteKey) => {
    setSelectedMemberId(null);
    setActiveRoute(route);
    setDrawerOpen(false);
  };

  const renderSidebarContent = () => (
    <SafeAreaView style={styles.sidebar}>
      <View style={styles.brandBox}>
        {publicConfig.logoUrl ? (
          <Image source={{ uri: publicConfig.logoUrl }} style={styles.brandLogoImg} />
        ) : (
          <View style={styles.brandBadge}>
            <Ionicons name="barbell" size={20} color="#041208" />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.brandName} numberOfLines={1}>
            {publicConfig.gymName}
          </Text>
          <Text style={styles.brandRole}>ADMIN PANEL • {user?.name}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.navList}>
        {NAV_ITEMS.map((item) => {
          const active = activeRoute === item.key && !selectedMemberId;
          return (
            <TouchableOpacity
              key={item.key}
              onPress={() => navigate(item.key)}
              style={[styles.navItem, active && styles.navItemActive]}
            >
              <Ionicons
                name={item.icon}
                size={19}
                color={
                  item.key === 'whatsapp'
                    ? COLORS.whatsapp
                    : active
                    ? COLORS.primaryBright
                    : COLORS.textSecondary
                }
              />
              <Text style={[styles.navLabel, active && styles.navLabelActive]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <TouchableOpacity onPress={logout} style={styles.logoutBtn}>
        <Ionicons name="log-out-outline" size={18} color={COLORS.danger} />
        <Text style={styles.logoutText}>Logout</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );

  const openMenu = () => {
    if (!isWideTablet) setDrawerOpen(true);
  };

  const renderScreen = () => {
    if (selectedMemberId) {
      return (
        <AdminMemberDetailScreen
          memberId={selectedMemberId}
          onBack={() => setSelectedMemberId(null)}
        />
      );
    }
    switch (activeRoute) {
      case 'dashboard':
        return <AdminDashboardScreen onOpenMenu={openMenu} onNavigate={navigate} />;
      case 'members':
        return (
          <AdminMembersScreen
            onOpenMenu={openMenu}
            onSelectMember={(id) => setSelectedMemberId(id)}
          />
        );
      case 'memberships':
        return <AdminMembershipsScreen onOpenMenu={openMenu} />;
      case 'payments':
        return <AdminPaymentsScreen onOpenMenu={openMenu} />;
      case 'attendance':
        return (
          <AdminAttendanceScreen
            onOpenMenu={openMenu}
            onOpenQrScanner={() => navigate('qrScanner')}
          />
        );
      case 'qrScanner':
        return <AdminQrScannerScreen onOpenMenu={openMenu} />;
      case 'aiAssistant':
        return <AdminAiAssistantScreen onOpenMenu={openMenu} />;
      case 'workouts':
        return <AdminWorkoutPlansScreen onOpenMenu={openMenu} />;
      case 'diets':
        return <AdminDietPlansScreen onOpenMenu={openMenu} />;
      case 'whatsapp':
        return <AdminWhatsAppScreen onOpenMenu={openMenu} />;
      case 'notifications':
        return <AdminNotificationsScreen onOpenMenu={openMenu} />;
      case 'reports':
        return <AdminReportsScreen onOpenMenu={openMenu} />;
      case 'auditLogs':
        return <AdminAuditLogsScreen onOpenMenu={openMenu} />;
      case 'settings':
        return <AdminSettingsScreen onOpenMenu={openMenu} />;
      default:
        return <AdminDashboardScreen onOpenMenu={openMenu} onNavigate={navigate} />;
    }
  };

  return (
    <View style={styles.root}>
      {isWideTablet ? <View style={styles.fixedSidebar}>{renderSidebarContent()}</View> : null}
      <View style={{ flex: 1 }}>{renderScreen()}</View>

      {!isWideTablet ? (
        <Modal
          visible={drawerOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setDrawerOpen(false)}
        >
          <View style={styles.drawerOverlay}>
            <View style={styles.drawerBox}>{renderSidebarContent()}</View>
            <TouchableOpacity style={{ flex: 1 }} onPress={() => setDrawerOpen(false)} />
          </View>
        </Modal>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: COLORS.bg },
  fixedSidebar: {
    width: 265,
    borderRightWidth: 1,
    borderRightColor: COLORS.border,
  },
  drawerOverlay: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  drawerBox: {
    width: 280,
    backgroundColor: COLORS.surface,
    borderRightWidth: 1,
    borderRightColor: COLORS.border,
  },
  sidebar: { flex: 1, backgroundColor: COLORS.surface },
  brandBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: SPACING.lg,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  brandBadge: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLogoImg: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  brandName: { color: COLORS.text, fontSize: 15, fontWeight: '900' },
  brandRole: { color: COLORS.primaryBright, fontSize: 10, fontWeight: '800', marginTop: 2 },
  navList: { padding: SPACING.md, gap: 4 },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
  },
  navItemActive: {
    backgroundColor: COLORS.primaryDim,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  navLabel: { color: COLORS.textSecondary, fontSize: 14, fontWeight: '700' },
  navLabelActive: { color: COLORS.text },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: SPACING.lg,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  logoutText: { color: COLORS.danger, fontSize: 14, fontWeight: '800' },
});

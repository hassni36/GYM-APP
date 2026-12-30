import React from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { createBottomTabNavigator, BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../theme/tokens';
import { UserDashboardScreen } from '../screens/user/UserDashboardScreen';
import { UserWalletScreen } from '../screens/user/UserWalletScreen';
import { UserMembershipPaymentsScreen } from '../screens/user/UserMembershipPaymentsScreen';
import { UserPlansScreen } from '../screens/user/UserPlansScreen';
import { UserAttendanceScreen } from '../screens/user/UserAttendanceScreen';
import { UserAiAssistantScreen } from '../screens/user/UserAiAssistantScreen';
import { UserMoreScreen } from '../screens/user/UserMoreScreen';

const Tab = createBottomTabNavigator();

const TAB_CONFIG: Record<string, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
  Home: { label: 'Home', icon: 'home' },
  Wallet: { label: 'Wallet & QR', icon: 'wallet' },
  'Fees & Plan': { label: 'Fees & Plan', icon: 'card' },
  Plans: { label: 'Plans', icon: 'barbell' },
  Attendance: { label: 'Attendance', icon: 'calendar' },
  'AI Coach': { label: 'AI Coach', icon: 'sparkles' },
  More: { label: 'More', icon: 'person-circle' },
};

const ScrollableTabBar: React.FC<BottomTabBarProps> = ({ state, navigation }) => {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, Platform.OS === 'android' ? 8 : 6);

  return (
    <View style={[styles.tabBarWrap, { paddingBottom: bottomPad }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabScroll}
      >
        {state.routes.map((route, idx) => {
          const focused = state.index === idx;
          const cfg = TAB_CONFIG[route.name] || { label: route.name, icon: 'ellipse' };
          const color = focused ? COLORS.primaryBright : COLORS.textMuted;

          return (
            <TouchableOpacity
              key={route.key}
              accessibilityRole="button"
              accessibilityState={focused ? { selected: true } : {}}
              onPress={() => {
                const event = navigation.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !event.defaultPrevented) {
                  navigation.navigate(route.name);
                }
              }}
              style={[styles.tabItem, focused && styles.tabItemActive]}
            >
              <Ionicons name={cfg.icon} size={20} color={color} />
              <Text
                numberOfLines={1}
                allowFontScaling={false}
                style={[styles.tabLabel, { color }]}
              >
                {cfg.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
};

export const UserNavigator: React.FC = () => {
  return (
    <Tab.Navigator
      tabBar={(props) => <ScrollableTabBar {...props} />}
      screenOptions={{ headerShown: false }}
    >
      <Tab.Screen name="Home">
        {(props) => (
          <UserDashboardScreen
            onNavigateTab={(tabName, params) => props.navigation.navigate(tabName, params)}
          />
        )}
      </Tab.Screen>
      <Tab.Screen name="Wallet" component={UserWalletScreen} />
      <Tab.Screen name="Fees & Plan" component={UserMembershipPaymentsScreen} />
      <Tab.Screen name="Plans" component={UserPlansScreen} />
      <Tab.Screen name="Attendance" component={UserAttendanceScreen} />
      <Tab.Screen name="AI Coach" component={UserAiAssistantScreen} />
      <Tab.Screen name="More" component={UserMoreScreen} />
    </Tab.Navigator>
  );
};

const styles = StyleSheet.create({
  tabBarWrap: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 6,
  },
  tabScroll: {
    flexGrow: 1,
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    gap: 2,
  },
  tabItem: {
    minWidth: 68,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabItemActive: {
    backgroundColor: 'rgba(34, 197, 94, 0.12)',
  },
  tabLabel: {
    fontSize: 10,
    fontWeight: '700',
  },
});

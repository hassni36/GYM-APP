import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import * as SecureStore from 'expo-secure-store';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api, setAuthToken } from '../api/client';
import { AuthUser } from '../types';

const TOKEN_KEY = 'irongrid_auth_token';

interface PublicConfig {
  gymName: string;
  logoUrl?: string;
  registrationEnabled: boolean;
  currencySymbol: string;
  timings: string;
  phone: string;
  whatsappNumber: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  profile: any;
  publicConfig: PublicConfig;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: {
    fullName: string;
    email: string;
    phone: string;
    whatsappNumber?: string;
    whatsappConsent?: boolean;
    password: string;
    gender?: string;
    age?: number | null;
    address?: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshPublicConfig: () => Promise<void>;
}

const DEFAULT_CONFIG: PublicConfig = {
  gymName: 'Fitness Freak',
  registrationEnabled: true,
  currencySymbol: 'Rs.',
  timings: 'Mon-Sat: 6:00 AM - 11:00 PM',
  phone: '+923001234567',
  whatsappNumber: '+923001234567',
};

const AuthContext = createContext<AuthContextValue | null>(null);

async function saveToken(token: string) {
  if (Platform.OS === 'web') {
    try {
      localStorage.setItem(TOKEN_KEY, token);
    } catch {}
    return;
  }
  await SecureStore.setItemAsync(TOKEN_KEY, token);
}

async function readToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(TOKEN_KEY);
}

async function clearToken() {
  if (Platform.OS === 'web') {
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch {}
    return;
  }
  await SecureStore.deleteItemAsync(TOKEN_KEY);
}

async function registerPushTokenWithBackend() {
  try {
    if (!Device.isDevice || Platform.OS === 'web') return null;
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    const tokenRes = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    if (tokenRes?.data) {
      await api.post('/auth/push-token', { token: tokenRes.data });
      return tokenRes.data;
    }
  } catch {
    // Push token registration is non-blocking on simulators/unconfigured EAS IDs
  }
  return null;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<any>(null);
  const [publicConfig, setPublicConfig] = useState<PublicConfig>(DEFAULT_CONFIG);
  const [isLoading, setIsLoading] = useState(true);
  const [pushToken, setPushToken] = useState<string | null>(null);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const res = await api.get('/auth/public-config');
      if (res.data?.data) {
        setPublicConfig(res.data.data);
      }
    } catch {
      // Keep default config when offline
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    const res = await api.get('/auth/me');
    setUser(res.data.data.user);
    setProfile(res.data.data.profile);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await refreshPublicConfig();
        const stored = await readToken();
        if (stored) {
          setAuthToken(stored);
          await refreshProfile();
          const pt = await registerPushTokenWithBackend();
          if (pt) setPushToken(pt);
        }
      } catch {
        setAuthToken(null);
        await clearToken();
        setUser(null);
        setProfile(null);
      } finally {
        setIsLoading(false);
      }
    })();
  }, [refreshProfile, refreshPublicConfig]);

  const login = async (email: string, password: string) => {
    const res = await api.post('/auth/login', { email: email.trim(), password });
    const { token, user: u, profile: p } = res.data.data;
    setAuthToken(token);
    await saveToken(token);
    setUser(u);
    setProfile(p);
    const pt = await registerPushTokenWithBackend();
    if (pt) setPushToken(pt);
  };

  const register = async (payload: Parameters<AuthContextValue['register']>[0]) => {
    const res = await api.post('/auth/register', payload);
    const { token, user: u, profile: p } = res.data.data;
    setAuthToken(token);
    await saveToken(token);
    setUser(u);
    setProfile(p);
    const pt = await registerPushTokenWithBackend();
    if (pt) setPushToken(pt);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout', { pushToken });
    } catch {}
    setAuthToken(null);
    await clearToken();
    setUser(null);
    setProfile(null);
    setPushToken(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        publicConfig,
        isLoading,
        login,
        register,
        logout,
        refreshProfile,
        refreshPublicConfig,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

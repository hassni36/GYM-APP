import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Image,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRoute } from '@react-navigation/native';
import { api, extractApiError } from '../../api/client';
import { DietPlan, WorkoutPlan } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { EmptyState } from '../../components/EmptyState';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

export const UserPlansScreen: React.FC = () => {
  const route = useRoute<any>();
  const [tab, setTab] = useState<'workout' | 'diet'>('workout');

  useEffect(() => {
    if (route.params?.tab === 'workout' || route.params?.tab === 'diet') {
      setTab(route.params.tab);
    }
  }, [route.params?.tab]);
  const [workouts, setWorkouts] = useState<WorkoutPlan[]>([]);
  const [diets, setDiets] = useState<DietPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const [wRes, dRes] = await Promise.all([api.get('/member/workouts'), api.get('/member/diets')]);
      setWorkouts(wRes.data.data || []);
      setDiets(dRes.data.data || []);
    } catch (err) {
      Alert.alert('Error', extractApiError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader title="My Workout & Diet Plans" />

      <View style={styles.tabRow}>
        <TouchableOpacity
          onPress={() => setTab('workout')}
          style={[styles.tabBtn, tab === 'workout' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'workout' && styles.tabTextActive]}>
            Workouts ({workouts.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('diet')}
          style={[styles.tabBtn, tab === 'diet' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'diet' && styles.tabTextActive]}>
            Diet Plans ({diets.length})
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={COLORS.primary}
          />
        }
      >
        {loading ? (
          <SkeletonLoader count={3} />
        ) : tab === 'workout' ? (
          workouts.length === 0 ? (
            <EmptyState
              icon="barbell-outline"
              title="No Workout Plan Assigned"
              subtitle="Ask your coach or Gym Admin to assign your personalized training routine."
            />
          ) : (
            workouts.map((w) => (
              <AppCard key={w._id}>
                <Text style={styles.title}>{w.title}</Text>
                <Text style={styles.sub}>
                  {w.goal} • {w.difficulty.toUpperCase()} • {w.durationWeeks} Weeks
                </Text>
                {w.description ? <Text style={styles.desc}>{w.description}</Text> : null}

                {w.days.map((d, idx) => (
                  <View key={idx} style={styles.dayBox}>
                    <Text style={styles.dayTitle}>
                      {d.dayName} {d.focus ? `— ${d.focus}` : ''}
                    </Text>
                    {d.exercises.map((ex, eIdx) => (
                      <View key={eIdx} style={styles.exCard}>
                        {ex.imageUrl ? (
                          <Image source={{ uri: ex.imageUrl }} style={styles.exImg} />
                        ) : null}
                        <Text style={styles.exName}>{ex.name}</Text>
                        <Text style={styles.exMeta}>
                          {ex.sets} Sets × {ex.reps} Reps • Rest {ex.restSeconds}s
                        </Text>
                        {ex.instructions ? (
                          <Text style={styles.exInst}>{ex.instructions}</Text>
                        ) : null}
                      </View>
                    ))}
                  </View>
                ))}
              </AppCard>
            ))
          )
        ) : diets.length === 0 ? (
          <EmptyState
            icon="nutrition-outline"
            title="No Diet Plan Assigned"
            subtitle="Your nutritionist or Gym Admin will assign a diet plan to your account."
          />
        ) : (
          diets.map((d) => (
            <AppCard key={d._id}>
              <Text style={styles.title}>{d.title}</Text>
              <Text style={styles.sub}>
                {d.goal} • Target: {d.dailyCaloriesTarget} kcal/day
              </Text>
              {[
                { label: 'Breakfast', items: d.breakfast },
                { label: 'Lunch', items: d.lunch },
                { label: 'Dinner', items: d.dinner },
                { label: 'Snacks', items: d.snacks },
              ].map((meal) => (
                <View key={meal.label} style={styles.dayBox}>
                  <Text style={styles.dayTitle}>{meal.label}</Text>
                  {(meal.items || []).length === 0 ? (
                    <Text style={styles.sub}>None specified</Text>
                  ) : (
                    meal.items.map((item, idx) => (
                      <View key={idx} style={{ marginTop: 4 }}>
                        {item.imageUrl ? (
                          <Image source={{ uri: item.imageUrl }} style={styles.exImg} />
                        ) : null}
                        <Text style={styles.exName}>
                          • {item.name} {item.portion ? `(${item.portion})` : ''}
                        </Text>
                        {item.calories ? (
                          <Text style={styles.exMeta}>
                            {item.calories} kcal {item.proteinGrams ? `• ${item.proteinGrams}g Protein` : ''}
                          </Text>
                        ) : null}
                      </View>
                    ))
                  )}
                </View>
              ))}
              {d.nutritionInstructions ? (
                <Text style={styles.instBanner}>{d.nutritionInstructions}</Text>
              ) : null}
            </AppCard>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  tabRow: { flexDirection: 'row', padding: SPACING.lg, paddingBottom: 0, gap: 8 },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  tabText: { color: COLORS.textSecondary, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: COLORS.primaryBright },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  title: { color: COLORS.text, fontSize: 18, fontWeight: '900' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 3 },
  desc: { color: COLORS.textMuted, fontSize: 12, marginTop: 6 },
  dayBox: {
    marginTop: 12,
    backgroundColor: COLORS.surfaceElevated,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  dayTitle: { color: COLORS.primaryBright, fontSize: 14, fontWeight: '800', marginBottom: 6 },
  exCard: { paddingVertical: 8, borderTopWidth: 1, borderTopColor: COLORS.border },
  exImg: { width: '100%', height: 120, borderRadius: 8, marginBottom: 8 },
  exName: { color: COLORS.text, fontSize: 14, fontWeight: '700' },
  exMeta: { color: COLORS.primary, fontSize: 12, fontWeight: '700', marginTop: 2 },
  exInst: { color: COLORS.textSecondary, fontSize: 12, marginTop: 3 },
  instBanner: {
    marginTop: 12,
    color: COLORS.primaryBright,
    backgroundColor: COLORS.primaryDim,
    padding: 10,
    borderRadius: 8,
    fontSize: 12,
  },
});

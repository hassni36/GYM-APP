import React, { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Alert,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, extractApiError } from '../../api/client';
import { MemberItem, WorkoutDay, WorkoutExercise, WorkoutPlan } from '../../types';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AppCard } from '../../components/AppCard';
import { AppButton } from '../../components/AppButton';
import { AppInput } from '../../components/AppInput';
import { SkeletonLoader } from '../../components/SkeletonLoader';
import { ConfirmModal } from '../../components/ConfirmModal';
import { EmptyState } from '../../components/EmptyState';
import { COLORS, RADIUS, SPACING } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

function emptyExercise(): WorkoutExercise {
  return {
    name: '',
    description: '',
    sets: 3,
    reps: '10-12',
    restSeconds: 60,
    instructions: '',
    imageUrl: '',
  };
}

function emptyDay(index: number): WorkoutDay {
  return {
    dayName: `Day ${index}`,
    focus: '',
    exercises: [emptyExercise()],
  };
}

export const AdminWorkoutPlansScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const [plans, setPlans] = useState<WorkoutPlan[]>([]);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<WorkoutPlan | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [goal, setGoal] = useState('Muscle Gain');
  const [difficulty, setDifficulty] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate');
  const [durationWeeks, setDurationWeeks] = useState('4');
  const [days, setDays] = useState<WorkoutDay[]>([emptyDay(1)]);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  const [deletePlanTarget, setDeletePlanTarget] = useState<WorkoutPlan | null>(null);
  const [deletingPlan, setDeletingPlan] = useState(false);
  const [deleteDayIdx, setDeleteDayIdx] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [wRes, mRes] = await Promise.all([
        api.get('/admin/plans/workouts'),
        api.get('/admin/members?limit=150'),
      ]);
      setPlans(wRes.data.data || []);
      setMembers(mRes.data.data.members || []);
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

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setGoal('Muscle Gain');
    setDifficulty('intermediate');
    setDurationWeeks('4');
    setDays([
      {
        dayName: 'Day 1 - Push',
        focus: 'Chest, Shoulders & Triceps',
        exercises: [
          {
            name: 'Bench Press',
            description: '',
            sets: 4,
            reps: '8-10',
            restSeconds: 90,
            instructions: '',
            imageUrl: '',
          },
        ],
      },
    ]);
    setSelectedMembers([]);
    setModalVisible(true);
  };

  const openEdit = (p: WorkoutPlan) => {
    setEditing(p);
    setTitle(p.title || '');
    setDescription(p.description || '');
    setGoal(p.goal || 'General Fitness');
    setDifficulty(p.difficulty || 'intermediate');
    setDurationWeeks(String(p.durationWeeks || 4));
    // Deep clone every day and every exercise so multi-day data is never truncated
    const clonedDays: WorkoutDay[] =
      p.days && p.days.length > 0
        ? p.days.map((d, idx) => ({
            _id: d._id,
            dayName: d.dayName || `Day ${idx + 1}`,
            focus: d.focus || '',
            exercises:
              d.exercises && d.exercises.length > 0
                ? d.exercises.map((ex) => ({
                    _id: ex._id,
                    name: ex.name || '',
                    description: ex.description || '',
                    sets: Number(ex.sets) || 3,
                    reps: ex.reps || '10-12',
                    restSeconds: Number(ex.restSeconds ?? 60),
                    instructions: ex.instructions || '',
                    imageUrl: ex.imageUrl || '',
                  }))
                : [emptyExercise()],
          }))
        : [emptyDay(1)];
    setDays(clonedDays);
    setSelectedMembers(
      (p.assignedMembers || []).map((m: any) => (typeof m === 'string' ? m : m._id))
    );
    setModalVisible(true);
  };

  const updateDayField = (dayIdx: number, field: keyof WorkoutDay, value: any) => {
    setDays((prev) => prev.map((d, i) => (i === dayIdx ? { ...d, [field]: value } : d)));
  };

  const updateExerciseField = (
    dayIdx: number,
    exIdx: number,
    field: keyof WorkoutExercise,
    value: any
  ) => {
    setDays((prev) =>
      prev.map((d, i) => {
        if (i !== dayIdx) return d;
        const nextEx = d.exercises.map((ex, j) => (j === exIdx ? { ...ex, [field]: value } : ex));
        return { ...d, exercises: nextEx };
      })
    );
  };

  const addExerciseToDay = (dayIdx: number) => {
    setDays((prev) =>
      prev.map((d, i) => (i === dayIdx ? { ...d, exercises: [...d.exercises, emptyExercise()] } : d))
    );
  };

  const removeExerciseFromDay = (dayIdx: number, exIdx: number) => {
    setDays((prev) =>
      prev.map((d, i) => {
        if (i !== dayIdx) return d;
        if (d.exercises.length <= 1) {
          Alert.alert('Minimum Required', 'Each workout day must have at least one exercise.');
          return d;
        }
        return { ...d, exercises: d.exercises.filter((_, j) => j !== exIdx) };
      })
    );
  };

  const confirmDeleteDay = () => {
    if (deleteDayIdx === null) return;
    setDays((prev) => prev.filter((_, i) => i !== deleteDayIdx));
    setDeleteDayIdx(null);
  };

  const toggleMember = (id: string) => {
    setSelectedMembers((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    if (!title.trim() || title.trim().length < 2) {
      return Alert.alert('Invalid Title', 'Plan title must be at least 2 characters.');
    }
    const weeks = Number(durationWeeks);
    if (!Number.isFinite(weeks) || weeks < 1) {
      return Alert.alert('Invalid Duration', 'Duration weeks must be 1 or greater.');
    }
    if (days.length === 0) {
      return Alert.alert('Days Required', 'Add at least one workout day.');
    }

    for (let i = 0; i < days.length; i += 1) {
      const d = days[i];
      if (!d.dayName.trim()) {
        return Alert.alert('Day Name Required', `Provide a name for Day #${i + 1}.`);
      }
      if (!d.exercises.length) {
        return Alert.alert('Exercise Required', `${d.dayName} needs at least one exercise.`);
      }
      for (let j = 0; j < d.exercises.length; j += 1) {
        const ex = d.exercises[j];
        if (!ex.name.trim()) {
          return Alert.alert(
            'Exercise Name Required',
            `Enter exercise #${j + 1} name in ${d.dayName}.`
          );
        }
        if (!Number.isFinite(Number(ex.sets)) || Number(ex.sets) < 1) {
          return Alert.alert('Invalid Sets', `Sets for "${ex.name}" must be at least 1.`);
        }
        if (!String(ex.reps || '').trim()) {
          return Alert.alert('Invalid Reps', `Enter reps for "${ex.name}".`);
        }
      }
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        goal: goal.trim() || 'General Fitness',
        difficulty,
        durationWeeks: Math.round(weeks),
        days: days.map((d) => ({
          dayName: d.dayName.trim(),
          focus: (d.focus || '').trim(),
          exercises: d.exercises.map((ex) => ({
            name: ex.name.trim(),
            description: (ex.description || '').trim(),
            sets: Math.max(1, Math.round(Number(ex.sets) || 3)),
            reps: String(ex.reps).trim(),
            restSeconds: Math.max(0, Math.round(Number(ex.restSeconds) || 0)),
            instructions: (ex.instructions || '').trim(),
            imageUrl: (ex.imageUrl || '').trim(),
          })),
        })),
        assignedMembers: selectedMembers,
      };
      if (editing) {
        await api.put(`/admin/plans/workouts/${editing._id}`, payload);
      } else {
        await api.post('/admin/plans/workouts', payload);
      }
      setModalVisible(false);
      await load();
    } catch (err) {
      Alert.alert('Save Failed', extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlan = async () => {
    if (!deletePlanTarget) return;
    setDeletingPlan(true);
    try {
      await api.delete(`/admin/plans/workouts/${deletePlanTarget._id}`);
      setDeletePlanTarget(null);
      await load();
    } catch (err) {
      Alert.alert('Delete Failed', extractApiError(err));
    } finally {
      setDeletingPlan(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Workout Plans"
        subtitle={`${plans.length} active programs`}
        onMenuPress={onOpenMenu}
        rightAction={<AppButton title="+ New Plan" compact onPress={openCreate} />}
      />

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
        ) : plans.length === 0 ? (
          <EmptyState
            icon="barbell-outline"
            title="No Workout Plans Yet"
            subtitle="Create multi-day workout schedules and assign them to members."
            actionLabel="Create Plan"
            onAction={openCreate}
          />
        ) : (
          plans.map((p) => (
            <AppCard key={p._id}>
              <Text style={styles.title}>{p.title}</Text>
              <Text style={styles.sub}>
                {p.goal} • {p.difficulty.toUpperCase()} • {p.durationWeeks || 4} Weeks •{' '}
                {p.days?.length || 0} Day(s) • {p.assignedMembers?.length || 0} Assigned
              </Text>
              {p.description ? <Text style={styles.desc}>{p.description}</Text> : null}
              {p.days?.map((d, idx) => (
                <View key={idx} style={styles.dayBox}>
                  <Text style={styles.dayTitle}>
                    {d.dayName} {d.focus ? `— ${d.focus}` : ''}
                  </Text>
                  {d.exercises.map((ex, eIdx) => (
                    <Text key={eIdx} style={styles.exText}>
                      • {ex.name}: {ex.sets} sets × {ex.reps} (Rest {ex.restSeconds}s)
                    </Text>
                  ))}
                </View>
              ))}
              <View style={styles.btnRow}>
                <AppButton
                  title="Edit & Assign"
                  variant="secondary"
                  compact
                  onPress={() => openEdit(p)}
                  style={{ flex: 1 }}
                />
                <AppButton
                  title="Delete"
                  variant="danger"
                  compact
                  onPress={() => setDeletePlanTarget(p)}
                  style={{ flex: 1 }}
                />
              </View>
            </AppCard>
          ))
        )}
      </ScrollView>

      <Modal visible={modalVisible} animationType="slide" onRequestClose={() => !saving && setModalVisible(false)}>
        <SafeAreaView style={styles.safe}>
          <ScreenHeader
            title={editing ? 'Edit Workout Plan' : 'Create Workout Plan'}
            subtitle={`${days.length} Day(s) configured`}
            onBackPress={() => !saving && setModalVisible(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
            <AppInput label="Plan Title *" value={title} onChangeText={setTitle} />
            <AppInput
              label="Description"
              value={description}
              onChangeText={setDescription}
              multiline
              placeholder="Optional overview or coaching notes"
            />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1.5 }}>
                <AppInput label="Goal" value={goal} onChangeText={setGoal} />
              </View>
              <View style={{ flex: 1 }}>
                <AppInput
                  label="Duration (Weeks)"
                  value={durationWeeks}
                  onChangeText={setDurationWeeks}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            <Text style={styles.secLbl}>DIFFICULTY</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
              {(['beginner', 'intermediate', 'advanced'] as const).map((lvl) => (
                <TouchableOpacity
                  key={lvl}
                  onPress={() => setDifficulty(lvl)}
                  style={[styles.chip, { flex: 1, alignItems: 'center' }, difficulty === lvl && styles.chipActive]}
                >
                  <Text style={[styles.chipText, difficulty === lvl && styles.chipTextActive]}>
                    {lvl.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.daysHeaderRow}>
              <Text style={styles.secLbl}>WORKOUT DAYS ({days.length})</Text>
              <AppButton
                title="+ Add Day"
                variant="secondary"
                compact
                onPress={() => setDays((prev) => [...prev, emptyDay(prev.length + 1)])}
              />
            </View>

            {days.map((day, dIdx) => (
              <AppCard key={dIdx} style={styles.dayEditorCard}>
                <View style={styles.dayHeaderBar}>
                  <Text style={styles.dayBadgeText}>Workout Day #{dIdx + 1}</Text>
                  {days.length > 1 ? (
                    <TouchableOpacity onPress={() => setDeleteDayIdx(dIdx)}>
                      <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
                    </TouchableOpacity>
                  ) : null}
                </View>

                <AppInput
                  label="Day Name *"
                  value={day.dayName}
                  onChangeText={(v) => updateDayField(dIdx, 'dayName', v)}
                  placeholder="e.g., Day 1 - Push"
                />
                <AppInput
                  label="Day Focus"
                  value={day.focus || ''}
                  onChangeText={(v) => updateDayField(dIdx, 'focus', v)}
                  placeholder="e.g., Chest, Shoulders, Triceps"
                />

                {day.exercises.map((ex, eIdx) => (
                  <View key={eIdx} style={styles.exerciseBox}>
                    <View style={styles.dayHeaderBar}>
                      <Text style={{ color: COLORS.textSecondary, fontWeight: '700', fontSize: 12 }}>
                        Exercise #{eIdx + 1}
                      </Text>
                      {day.exercises.length > 1 ? (
                        <TouchableOpacity onPress={() => removeExerciseFromDay(dIdx, eIdx)}>
                          <Ionicons name="close-circle-outline" size={18} color={COLORS.danger} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                    <AppInput
                      label="Exercise Name *"
                      value={ex.name}
                      onChangeText={(v) => updateExerciseField(dIdx, eIdx, 'name', v)}
                    />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <AppInput
                          label="Sets"
                          value={String(ex.sets)}
                          keyboardType="number-pad"
                          onChangeText={(v) =>
                            updateExerciseField(dIdx, eIdx, 'sets', Number(v.replace(/[^\d]/g, '')) || 0)
                          }
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <AppInput
                          label="Reps"
                          value={ex.reps}
                          onChangeText={(v) => updateExerciseField(dIdx, eIdx, 'reps', v)}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <AppInput
                          label="Rest (s)"
                          value={String(ex.restSeconds)}
                          keyboardType="number-pad"
                          onChangeText={(v) =>
                            updateExerciseField(
                              dIdx,
                              eIdx,
                              'restSeconds',
                              Number(v.replace(/[^\d]/g, '')) || 0
                            )
                          }
                        />
                      </View>
                    </View>
                    <AppInput
                      label="Instructions"
                      value={ex.instructions || ''}
                      onChangeText={(v) => updateExerciseField(dIdx, eIdx, 'instructions', v)}
                    />
                  </View>
                ))}

                <AppButton
                  title={`+ Add Exercise to ${day.dayName || `Day ${dIdx + 1}`}`}
                  variant="ghost"
                  compact
                  onPress={() => addExerciseToDay(dIdx)}
                />
              </AppCard>
            ))}

            <Text style={styles.secLbl}>ASSIGN TO MEMBERS ({selectedMembers.length})</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
              {members.map((m) => {
                const active = selectedMembers.includes(m._id);
                return (
                  <TouchableOpacity
                    key={m._id}
                    onPress={() => toggleMember(m._id)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {m.fullName}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <AppButton title="Save Complete Workout Plan" onPress={handleSave} loading={saving} />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <ConfirmModal
        visible={deleteDayIdx !== null}
        title="Remove Workout Day?"
        message="This will remove this day and all its exercises from the workout plan."
        confirmLabel="Remove Day"
        danger
        onConfirm={confirmDeleteDay}
        onCancel={() => setDeleteDayIdx(null)}
      />

      <ConfirmModal
        visible={Boolean(deletePlanTarget)}
        title="Delete Workout Plan?"
        message={`Delete "${deletePlanTarget?.title}"? It will also be unassigned from members.`}
        confirmLabel="Delete Plan"
        danger
        loading={deletingPlan}
        onConfirm={handleDeletePlan}
        onCancel={() => setDeletePlanTarget(null)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  title: { color: COLORS.text, fontSize: 17, fontWeight: '800' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 3 },
  desc: { color: COLORS.textMuted, fontSize: 12, marginTop: 6 },
  dayBox: {
    marginTop: 10,
    backgroundColor: COLORS.surfaceElevated,
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  dayTitle: { color: COLORS.primaryBright, fontSize: 13, fontWeight: '800', marginBottom: 4 },
  exText: { color: COLORS.text, fontSize: 12, marginTop: 2 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  secLbl: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 8 },
  daysHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  dayEditorCard: {
    marginBottom: 14,
    borderColor: COLORS.primary,
  },
  dayHeaderBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  dayBadgeText: {
    color: COLORS.primaryBright,
    fontSize: 14,
    fontWeight: '900',
  },
  exerciseBox: {
    backgroundColor: COLORS.surfaceElevated,
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  chipActive: { backgroundColor: COLORS.primaryDim, borderColor: COLORS.primary },
  chipText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: COLORS.primaryBright },
});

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
import { DietPlan, MealItem, MemberItem } from '../../types';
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

type MealKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks';

const MEAL_SECTIONS: Array<{ key: MealKey; label: string }> = [
  { key: 'breakfast', label: 'Breakfast' },
  { key: 'lunch', label: 'Lunch' },
  { key: 'dinner', label: 'Dinner' },
  { key: 'snacks', label: 'Snacks' },
];

function emptyMealItem(): MealItem {
  return { name: '', portion: '', calories: 0, proteinGrams: 0, notes: '', imageUrl: '' };
}

function cloneMealArray(items?: MealItem[]): MealItem[] {
  if (!Array.isArray(items)) return [];
  return items.map((item) => ({
    _id: item._id,
    name: item.name || '',
    portion: item.portion || '',
    calories: Number(item.calories || 0),
    proteinGrams: Number(item.proteinGrams || 0),
    notes: item.notes || '',
    imageUrl: item.imageUrl || '',
  }));
}

export const AdminDietPlansScreen: React.FC<Props> = ({ onOpenMenu }) => {
  const [plans, setPlans] = useState<DietPlan[]>([]);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [modalVisible, setModalVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<DietPlan | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [goal, setGoal] = useState('Lean Muscle');
  const [calories, setCalories] = useState('2200');
  const [meals, setMeals] = useState<Record<MealKey, MealItem[]>>({
    breakfast: [emptyMealItem()],
    lunch: [],
    dinner: [],
    snacks: [],
  });
  const [instructions, setInstructions] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  const [deleteTarget, setDeleteTarget] = useState<DietPlan | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [dRes, mRes] = await Promise.all([
        api.get('/admin/plans/diets'),
        api.get('/admin/members?limit=150'),
      ]);
      setPlans(dRes.data.data || []);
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
    setGoal('Lean Muscle');
    setCalories('2200');
    setMeals({
      breakfast: [{ name: '', portion: '', calories: 0, proteinGrams: 0, notes: '', imageUrl: '' }],
      lunch: [],
      dinner: [],
      snacks: [],
    });
    setInstructions('Stay hydrated and follow assigned portion sizes.');
    setSelectedMembers([]);
    setModalVisible(true);
  };

  const openEdit = (p: DietPlan) => {
    setEditing(p);
    setTitle(p.title || '');
    setDescription(p.description || '');
    setGoal(p.goal || 'Lean Muscle');
    setCalories(String(p.dailyCaloriesTarget ?? 0));
    setMeals({
      breakfast: cloneMealArray(p.breakfast),
      lunch: cloneMealArray(p.lunch),
      dinner: cloneMealArray(p.dinner),
      snacks: cloneMealArray(p.snacks),
    });
    setInstructions(p.nutritionInstructions || '');
    setSelectedMembers(
      (p.assignedMembers || []).map((m: any) => (typeof m === 'string' ? m : m._id))
    );
    setModalVisible(true);
  };

  const addMealItem = (mealKey: MealKey) => {
    setMeals((prev) => ({ ...prev, [mealKey]: [...prev[mealKey], emptyMealItem()] }));
  };

  const removeMealItem = (mealKey: MealKey, index: number) => {
    setMeals((prev) => ({
      ...prev,
      [mealKey]: prev[mealKey].filter((_, idx) => idx !== index),
    }));
  };

  const updateMealItem = (mealKey: MealKey, index: number, field: keyof MealItem, value: any) => {
    setMeals((prev) => ({
      ...prev,
      [mealKey]: prev[mealKey].map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item
      ),
    }));
  };

  const handleSave = async () => {
    if (!title.trim() || title.trim().length < 2) {
      return Alert.alert('Required', 'Diet plan title (min 2 chars) is required.');
    }
    const targetKcal = Number(calories);
    if (!Number.isFinite(targetKcal) || targetKcal < 0) {
      return Alert.alert('Invalid Calories', 'Daily target calories must be 0 or greater.');
    }

    const sanitizedMeals: Record<MealKey, MealItem[]> = {
      breakfast: [],
      lunch: [],
      dinner: [],
      snacks: [],
    };

    for (const section of MEAL_SECTIONS) {
      for (let i = 0; i < meals[section.key].length; i += 1) {
        const item = meals[section.key][i];
        if (!item.name.trim()) {
          return Alert.alert(
            'Food Name Required',
            `Enter a food name for ${section.label} item #${i + 1} (or remove the blank row).`
          );
        }
        const cal = Number(item.calories || 0);
        const prot = Number(item.proteinGrams || 0);
        if (!Number.isFinite(cal) || cal < 0 || !Number.isFinite(prot) || prot < 0) {
          return Alert.alert('Invalid Nutrition', `Calories and protein for "${item.name}" must be >= 0.`);
        }
        sanitizedMeals[section.key].push({
          name: item.name.trim(),
          portion: (item.portion || '').trim(),
          calories: cal,
          proteinGrams: prot,
          notes: (item.notes || '').trim(),
          imageUrl: (item.imageUrl || '').trim(),
        });
      }
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        goal: goal.trim() || 'Lean Muscle',
        dailyCaloriesTarget: targetKcal,
        breakfast: sanitizedMeals.breakfast,
        lunch: sanitizedMeals.lunch,
        dinner: sanitizedMeals.dinner,
        snacks: sanitizedMeals.snacks,
        nutritionInstructions: instructions.trim(),
        assignedMembers: selectedMembers,
      };
      if (editing) {
        await api.put(`/admin/plans/diets/${editing._id}`, payload);
      } else {
        await api.post('/admin/plans/diets', payload);
      }
      setModalVisible(false);
      await load();
    } catch (err) {
      Alert.alert('Save Failed', extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/admin/plans/diets/${deleteTarget._id}`);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      Alert.alert('Delete Failed', extractApiError(err));
    } finally {
      setDeleting(false);
    }
  };

  const formatMealSummary = (items?: MealItem[]) => {
    if (!items || items.length === 0) return '-';
    return items
      .map((i) => `${i.name}${i.portion ? ` (${i.portion})` : ''}${i.calories ? ` [${i.calories} kcal]` : ''}`)
      .join(', ');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScreenHeader
        title="Diet & Nutrition Plans"
        subtitle={`${plans.length} plans`}
        onMenuPress={onOpenMenu}
        rightAction={<AppButton title="+ New Diet" compact onPress={openCreate} />}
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
            icon="nutrition-outline"
            title="No Diet Plans Yet"
            subtitle="Create structured meal plans with portions, calories, and protein macros."
            actionLabel="Create Diet Plan"
            onAction={openCreate}
          />
        ) : (
          plans.map((p) => (
            <AppCard key={p._id}>
              <Text style={styles.title}>{p.title}</Text>
              <Text style={styles.sub}>
                {p.goal} • {p.dailyCaloriesTarget} kcal/day • {p.assignedMembers?.length || 0} Members
              </Text>
              <View style={styles.mealBox}>
                {MEAL_SECTIONS.map((sec) => (
                  <Text key={sec.key} style={styles.mealLine}>
                    <Text style={styles.mealKey}>{sec.label}: </Text>
                    {formatMealSummary(p[sec.key])}
                  </Text>
                ))}
              </View>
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
                  onPress={() => setDeleteTarget(p)}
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
            title={editing ? 'Edit Diet Plan' : 'Create Diet Plan'}
            onBackPress={() => !saving && setModalVisible(false)}
          />
          <ScrollView contentContainerStyle={{ padding: SPACING.lg, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
            <AppInput label="Plan Title *" value={title} onChangeText={setTitle} />
            <AppInput label="Description" value={description} onChangeText={setDescription} multiline />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1.4 }}>
                <AppInput label="Goal" value={goal} onChangeText={setGoal} />
              </View>
              <View style={{ flex: 1 }}>
                <AppInput
                  label="Daily Target (kcal)"
                  value={calories}
                  onChangeText={setCalories}
                  keyboardType="number-pad"
                />
              </View>
            </View>

            {MEAL_SECTIONS.map((section) => (
              <AppCard key={section.key} style={styles.mealEditorCard}>
                <View style={styles.mealHeaderBar}>
                  <Text style={styles.mealEditorTitle}>
                    {section.label} ({meals[section.key].length})
                  </Text>
                  <AppButton
                    title="+ Add Item"
                    variant="secondary"
                    compact
                    onPress={() => addMealItem(section.key)}
                  />
                </View>

                {meals[section.key].length === 0 ? (
                  <Text style={styles.emptyMeal}>No items added for {section.label}.</Text>
                ) : (
                  meals[section.key].map((item, idx) => (
                    <View key={idx} style={styles.foodBox}>
                      <View style={styles.mealHeaderBar}>
                        <Text style={styles.foodIdx}>Food Item #{idx + 1}</Text>
                        <TouchableOpacity onPress={() => removeMealItem(section.key, idx)}>
                          <Ionicons name="trash-outline" size={18} color={COLORS.danger} />
                        </TouchableOpacity>
                      </View>
                      <AppInput
                        label="Food Name *"
                        value={item.name}
                        onChangeText={(v) => updateMealItem(section.key, idx, 'name', v)}
                        placeholder="e.g., Grilled Chicken Breast"
                      />
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <View style={{ flex: 1.2 }}>
                          <AppInput
                            label="Portion / Qty"
                            value={item.portion || ''}
                            onChangeText={(v) => updateMealItem(section.key, idx, 'portion', v)}
                            placeholder="200g / 1 cup"
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <AppInput
                            label="Calories"
                            value={String(item.calories ?? 0)}
                            keyboardType="number-pad"
                            onChangeText={(v) =>
                              updateMealItem(
                                section.key,
                                idx,
                                'calories',
                                Number(v.replace(/[^\d]/g, '')) || 0
                              )
                            }
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <AppInput
                            label="Protein (g)"
                            value={String(item.proteinGrams ?? 0)}
                            keyboardType="number-pad"
                            onChangeText={(v) =>
                              updateMealItem(
                                section.key,
                                idx,
                                'proteinGrams',
                                Number(v.replace(/[^\d]/g, '')) || 0
                              )
                            }
                          />
                        </View>
                      </View>
                      <AppInput
                        label="Item Notes"
                        value={item.notes || ''}
                        onChangeText={(v) => updateMealItem(section.key, idx, 'notes', v)}
                        placeholder="Optional preparation note"
                      />
                    </View>
                  ))
                )}
              </AppCard>
            ))}

            <AppInput
              label="Nutrition Instructions"
              value={instructions}
              onChangeText={setInstructions}
              multiline
            />

            <Text style={styles.secLbl}>ASSIGN TO MEMBERS ({selectedMembers.length})</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
              {members.map((m) => {
                const active = selectedMembers.includes(m._id);
                return (
                  <TouchableOpacity
                    key={m._id}
                    onPress={() =>
                      setSelectedMembers((prev) =>
                        prev.includes(m._id) ? prev.filter((x) => x !== m._id) : [...prev, m._id]
                      )
                    }
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>
                      {m.fullName}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <AppButton title="Save Complete Diet Plan" onPress={handleSave} loading={saving} />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <ConfirmModal
        visible={Boolean(deleteTarget)}
        title="Delete Diet Plan?"
        message={`Delete "${deleteTarget?.title}"? Assigned members will lose access to this plan.`}
        confirmLabel="Delete Plan"
        danger
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  scroll: { padding: SPACING.lg, gap: SPACING.md, paddingBottom: 40 },
  title: { color: COLORS.text, fontSize: 17, fontWeight: '800' },
  sub: { color: COLORS.textSecondary, fontSize: 12, marginTop: 3 },
  mealBox: {
    marginTop: 10,
    backgroundColor: COLORS.surfaceElevated,
    padding: 10,
    borderRadius: RADIUS.md,
    gap: 4,
  },
  mealLine: { color: COLORS.text, fontSize: 12 },
  mealKey: { color: COLORS.primaryBright, fontWeight: '800' },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  secLbl: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 8 },
  mealEditorCard: {
    marginBottom: 14,
  },
  mealHeaderBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  mealEditorTitle: { color: COLORS.primaryBright, fontSize: 15, fontWeight: '900' },
  emptyMeal: { color: COLORS.textMuted, fontSize: 12 },
  foodBox: {
    backgroundColor: COLORS.surfaceElevated,
    padding: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10,
  },
  foodIdx: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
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

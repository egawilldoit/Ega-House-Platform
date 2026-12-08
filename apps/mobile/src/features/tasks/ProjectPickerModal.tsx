import AsyncStorage from "@react-native-async-storage/async-storage";
import type { MobileTaskProject } from "@ega/contracts/mobile";
import { Check, X } from "lucide-react-native";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText, IconButton, Input, Press, SheetHandle } from "../../components/ui";
import { useTheme } from "../../theme/tokens";

export const LAST_PROJECT_STORAGE_KEY = "ega.mobile.last-project-id.v1";

/** Remember the last project used when creating a task. */
export async function getLastProjectId(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(LAST_PROJECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

export async function saveLastProjectId(projectId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(LAST_PROJECT_STORAGE_KEY, projectId);
  } catch {
    // A storage failure must never block creating a task.
  }
}

export function ProjectPickerModal({
  visible,
  projects,
  selectedId,
  onSelect,
  onClose,
}: {
  visible: boolean;
  projects: MobileTaskProject[];
  selectedId: string | null;
  onSelect: (projectId: string) => void;
  onClose: () => void;
}) {
  const { colors, spacing, radius } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (visible) setQuery("");
  }, [visible]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return projects;
    return projects.filter((project) => project.name.toLowerCase().includes(needle));
  }, [projects, query]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss project picker"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderTopLeftRadius: radius.lg,
              borderTopRightRadius: radius.lg,
            },
          ]}
        >
          <SheetHandle />
          <View
            style={[
              styles.header,
              { borderBottomColor: colors.border, padding: spacing.lg },
            ]}
          >
            <AppText variant="title">Project</AppText>
            <IconButton accessibilityLabel="Close project picker" onPress={onClose}>
              <X color={colors.muted} size={22} />
            </IconButton>
          </View>

          <View style={{ padding: spacing.lg }}>
            <Input
              label="Search"
              value={query}
              onChangeText={setQuery}
              placeholder="Search projects…"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          <FlatList
            data={filtered}
            keyExtractor={(project) => project.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: spacing.lg,
              paddingBottom: insets.bottom + spacing.xl,
            }}
            ItemSeparatorComponent={() => (
              <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />
            )}
            renderItem={({ item }) => {
              const selected = item.id === selectedId;
              return (
                <Press
                  haptic="selection"
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    onSelect(item.id);
                    onClose();
                  }}
                  style={[styles.row, { gap: spacing.sm }]}
                >
                  <AppText
                    variant="bodyLarge"
                    color={selected ? colors.foreground : colors.muted}
                    numberOfLines={1}
                    style={styles.rowLabel}
                  >
                    {item.name}
                  </AppText>
                  {selected ? <Check color={colors.accent} size={20} /> : null}
                </Press>
              );
            }}
            ListEmptyComponent={
              <AppText variant="meta" color={colors.muted} style={{ paddingVertical: spacing.lg }}>
                {projects.length === 0 ? "No projects yet." : "No matching projects."}
              </AppText>
            }
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end" },
  sheet: { maxHeight: "82%", borderTopWidth: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  row: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
  },
  rowLabel: { flex: 1 },
});

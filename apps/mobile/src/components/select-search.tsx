import { Ionicons } from "@expo/vector-icons";
import { useMemo, useState } from "react";
import { FlatList, Modal, Pressable, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { fontFamily, useTheme } from "@/lib/theme.tsx";

import { PressableScale, Text, type IconName } from "./ui.tsx";

export interface SelectOption {
  id: string;
  label: string;
  /** Other names to match when searching (e.g. the Assamese name). */
  keywords?: string[];
  /** A quiet note on the right of the row (e.g. how many questions). */
  hint?: string;
  disabled?: boolean;
}

/**
 * A dropdown field that opens a searchable list in a bottom sheet. For long lists (districts)
 * where chips would fill the screen.
 */
export function SearchableSelect({
  value,
  options,
  onChange,
  placeholder,
  searchPlaceholder,
  emptyText,
  accessibilityLabel,
  icon = "location-outline",
  focusSearch = true,
}: {
  value: string | null;
  options: SelectOption[];
  onChange: (id: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  emptyText: string;
  accessibilityLabel: string;
  icon?: IconName;
  /** Opens the keyboard at once; off for short lists, where it would cover them. */
  focusSearch?: boolean;
}) {
  const { c, space, radius } = useTheme();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = options.find((o) => o.id === value) ?? null;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      [o.label, ...(o.keywords ?? [])].some((name) => name.toLowerCase().includes(q)),
    );
  }, [options, query]);

  const close = () => {
    setOpen(false);
    setQuery("");
  };

  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        haptics="selection"
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: selected?.label ?? placeholder }}
        style={{
          minHeight: 52,
          flexDirection: "row",
          alignItems: "center",
          gap: space[2],
          paddingHorizontal: space[4],
          borderWidth: selected ? 2 : 1,
          borderColor: selected ? c.accent : c.border,
          borderRadius: radius.lg,
          backgroundColor: c.surface,
        }}
      >
        <Ionicons name={icon} size={20} color={selected ? c.accent : c.textMuted} />
        <Text
          style={{ flex: 1 }}
          weight={selected ? "semibold" : "regular"}
          color={selected ? c.text : c.textMuted}
          numberOfLines={1}
        >
          {selected?.label ?? placeholder}
        </Text>
        <Ionicons name="chevron-down" size={20} color={c.textMuted} />
      </PressableScale>

      <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
        <Pressable
          onPress={close}
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)" }}
          accessibilityLabel="close"
        />
        <View
          style={{
            height: Math.round(height * 0.75),
            backgroundColor: c.surface,
            borderTopLeftRadius: radius.sheet,
            borderTopRightRadius: radius.sheet,
            paddingTop: space[3],
            paddingHorizontal: space[4],
            paddingBottom: Math.max(insets.bottom, space[3]),
            gap: space[3],
          }}
        >
          <View
            style={{
              alignSelf: "center",
              width: 40,
              height: 4,
              borderRadius: 2,
              backgroundColor: c.border,
            }}
          />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: space[2],
              minHeight: 48,
              paddingHorizontal: space[3],
              borderRadius: radius.md,
              backgroundColor: c.surfaceMuted,
            }}
          >
            <Ionicons name="search" size={18} color={c.textMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={searchPlaceholder}
              placeholderTextColor={c.textMuted}
              accessibilityLabel={searchPlaceholder}
              autoFocus={focusSearch}
              autoCorrect={false}
              style={{
                flex: 1,
                fontSize: 16,
                color: c.text,
                fontFamily: fontFamily.en.regular,
                paddingVertical: space[2],
              }}
            />
            {query ? (
              <Pressable onPress={() => setQuery("")} accessibilityLabel="clear" hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={c.textMuted} />
              </Pressable>
            ) : null}
          </View>
          <FlatList
            data={shown}
            keyExtractor={(o) => o.id}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text color={c.textMuted} style={{ textAlign: "center", marginTop: space[6] }}>
                {emptyText}
              </Text>
            }
            renderItem={({ item }) => {
              const on = item.id === value;
              return (
                <Pressable
                  disabled={item.disabled}
                  onPress={() => {
                    onChange(item.id);
                    close();
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: Boolean(item.disabled) }}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space[2],
                    minHeight: 48,
                    paddingHorizontal: space[3],
                    borderRadius: radius.md,
                    opacity: item.disabled ? 0.5 : 1,
                    backgroundColor: on ? c.accentSoft : pressed ? c.surfaceMuted : "transparent",
                  })}
                >
                  <Text style={{ flex: 1 }} weight={on ? "semibold" : "regular"}>
                    {item.label}
                  </Text>
                  {item.hint ? (
                    <Text variant="caption" color={c.textMuted}>
                      {item.hint}
                    </Text>
                  ) : null}
                  {on ? <Ionicons name="checkmark" size={20} color={c.accent} /> : null}
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
    </>
  );
}

import type { ReactNode } from "react";
import { Modal, Pressable, View } from "react-native";

import { useTheme } from "@/lib/theme.tsx";

/** A bottom sheet: dims the screen, closes on a tap outside. */
export function Sheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { c, space, radius } = useTheme();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable
        onPress={onClose}
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.4)" }}
        accessibilityLabel="close"
      />
      <View
        style={{
          backgroundColor: c.surface,
          borderTopLeftRadius: radius.sheet,
          borderTopRightRadius: radius.sheet,
          padding: space[5],
          paddingBottom: space[8],
          gap: space[3],
        }}
      >
        {children}
      </View>
    </Modal>
  );
}

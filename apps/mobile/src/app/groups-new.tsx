import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { TextInput } from "react-native";

import { Button, Card, IconButton, Message, Row, Screen, Text } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, ApiError } from "@/lib/api.ts";
import { useTheme } from "@/lib/theme.tsx";

/** Make a group, or join one with the code a friend sent. */
export default function GroupsNew() {
  const { c, space, radius } = useTheme();
  const { t } = useT();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const input = {
    minHeight: 52,
    borderWidth: 1,
    borderColor: c.border,
    borderRadius: radius.md,
    paddingHorizontal: space[3],
    fontSize: 18,
    color: c.text,
    backgroundColor: c.surface,
  } as const;

  async function go(path: string, body: unknown) {
    setProblem(null);
    try {
      const group = await api<{ id: string }>(path, { method: "POST", body });
      await queryClient.invalidateQueries({ queryKey: ["groups"] });
      router.replace({ pathname: "/group", params: { id: group.id } });
    } catch (error) {
      if (error instanceof ApiError && error.code === "SIGN_IN_REQUIRED")
        setProblem(t("groupsSignIn"));
      else if (error instanceof ApiError && error.status === 404) setProblem(t("liveNotFound"));
      else setProblem(t("somethingWrong"));
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton icon="chevron-back" label={t("close")} onPress={() => router.back()} />
        <Text variant="title" weight="bold">
          {t("groupsTitle")}
        </Text>
      </Row>
      {problem ? (
        <Message
          title={problem}
          icon="information-circle-outline"
          action={problem === t("groupsSignIn") ? t("signIn") : undefined}
          onAction={() => router.push("/sign-in")}
        />
      ) : null}
      <Card>
        <Text weight="semibold">{t("groupCreate")}</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          maxLength={40}
          placeholder={t("groupName")}
          placeholderTextColor={c.textMuted}
          style={input}
        />
        <Button
          title={t("groupCreate")}
          disabled={name.trim().length < 2}
          onPress={() => go("/groups", { name: name.trim() })}
        />
      </Card>
      <Card>
        <Text weight="semibold">{t("groupJoin")}</Text>
        <TextInput
          value={code}
          onChangeText={(v) =>
            setCode(
              v
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, "")
                .slice(0, 8),
            )
          }
          autoCapitalize="characters"
          placeholder={t("groupCode")}
          placeholderTextColor={c.textMuted}
          style={[input, { letterSpacing: 4 }]}
        />
        <Button
          title={t("groupJoin")}
          variant="secondary"
          disabled={code.length !== 8}
          onPress={() => go("/groups/join", { code })}
        />
      </Card>
    </Screen>
  );
}

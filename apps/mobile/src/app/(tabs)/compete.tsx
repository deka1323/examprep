import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";

import {
  Avatar,
  Button,
  Card,
  Chip,
  HeroCard,
  IconBadge,
  Loading,
  Message,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api, ApiError, Offline } from "@/lib/api.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type {
  Board,
  BoardPeriod,
  BoardRow,
  BoardScope,
  ChallengeItem,
  GroupItem,
  Me,
  PreviousBoard,
} from "@/lib/types.ts";

const PERIODS: BoardPeriod[] = ["DAILY", "WEEKLY", "MONTHLY", "ALL_TIME"];
const SCOPES: BoardScope[] = ["GLOBAL", "DISTRICT", "BLOCK", "VILLAGE"];
const MEDAL = ["#C9A227", "#9AA3AE", "#B07A4A"];

/** Live quizzes with friends, and leaderboards. */
export default function CompeteScreen() {
  const { c, space, radius, onHero } = useTheme();
  const { t, pick } = useT();
  const paperId = usePrimaryPaper();
  const [period, setPeriod] = useState<BoardPeriod>("WEEKLY");
  const [scope, setScope] = useState<BoardScope>("GLOBAL");
  const [mine, setMine] = useState(true);
  const params = new URLSearchParams({
    scope,
    period,
    ...(mine && paperId ? { paperId } : {}),
  }).toString();
  const board = useQuery({
    queryKey: ["board", params],
    queryFn: () => api<Board>(`/leaderboards?${params}`),
    staleTime: 30_000,
  });
  const previous = useQuery({
    queryKey: ["board-previous", params],
    queryFn: () => api<PreviousBoard>(`/leaderboards/previous?${params}`),
    enabled: period !== "ALL_TIME",
  });
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me") });
  const challenges = useQuery({
    queryKey: ["challenges"],
    queryFn: () => api<ChallengeItem[]>("/challenges"),
  });
  const groups = useQuery({ queryKey: ["groups"], queryFn: () => api<GroupItem[]>("/groups") });
  const [challengeCode, setChallengeCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [challengeProblem, setChallengeProblem] = useState<string | null>(null);

  async function createChallenge() {
    if (!paperId) {
      setChallengeProblem(t("noPaper"));
      return;
    }
    setCreating(true);
    setChallengeProblem(null);
    try {
      const created = await api<{ inviteCode: string }>("/challenges", {
        method: "POST",
        body: { ...(paperId ? { examPaperId: paperId } : {}), questionCount: 10 },
      });
      router.push({ pathname: "/challenge", params: { code: created.inviteCode } });
    } catch (error) {
      setChallengeProblem(
        error instanceof ApiError && error.code === "TOO_FEW_QUESTIONS"
          ? t("liveTooFew")
          : t("somethingWrong"),
      );
    } finally {
      setCreating(false);
    }
  }
  const myId = me.data?.id;
  const noPlace = board.error instanceof ApiError && board.error.code === "NO_PLACE";

  const row = (r: BoardRow, highlight: boolean) => (
    <Row
      key={`${r.rank}-${r.userId}`}
      style={{
        minHeight: 56,
        paddingHorizontal: space[3],
        gap: space[3],
        borderRadius: radius.lg,
        backgroundColor: highlight ? c.accentSoft : "transparent",
      }}
    >
      <Text
        weight="bold"
        color={highlight ? c.onAccentSoft : c.textMuted}
        style={{ width: 28, textAlign: "center", fontVariant: ["tabular-nums"] }}
      >
        {String(r.rank)}
      </Text>
      <Avatar name={r.name} size={36} ring={r.rank <= 3 ? MEDAL[r.rank - 1] : undefined} />
      <View style={{ flex: 1 }}>
        <Text weight={highlight ? "bold" : "medium"} numberOfLines={1}>
          {r.name}
        </Text>
        {r.district && scope === "GLOBAL" ? (
          <Text variant="caption" color={c.textMuted}>
            {pick(r.district)}
          </Text>
        ) : null}
      </View>
      <Text weight="bold" style={{ fontVariant: ["tabular-nums"] }}>
        {t("pointsShort", { n: r.points })}
      </Text>
    </Row>
  );

  /** The top three on steps: second, first, third. */
  const podium = (rows: BoardRow[]) => (
    <Row style={{ alignItems: "flex-end", gap: space[2], paddingTop: space[4] }}>
      {[rows[1], rows[0], rows[2]].map((r, i) => {
        if (!r) return <View key={i} style={{ flex: 1 }} />;
        const first = r.rank === 1;
        const step = [64, 92, 48][i]!;
        const medal = MEDAL[r.rank - 1]!;
        return (
          <View key={r.userId} style={{ flex: 1, alignItems: "center", gap: space[1] }}>
            {first ? <Ionicons name="trophy" size={22} color={medal} /> : null}
            <Avatar name={r.name} size={first ? 64 : 52} ring={medal} />
            <Text variant="caption" weight="bold" numberOfLines={1} style={{ maxWidth: "100%" }}>
              {r.name}
            </Text>
            <Text variant="caption" color={c.textMuted} style={{ fontVariant: ["tabular-nums"] }}>
              {t("pointsShort", { n: r.points })}
            </Text>
            <View
              style={{
                alignSelf: "stretch",
                height: step,
                borderTopLeftRadius: radius.md,
                borderTopRightRadius: radius.md,
                backgroundColor: r.userId === myId ? c.accentSoft : c.surfaceMuted,
                borderTopWidth: 4,
                borderTopColor: medal,
                alignItems: "center",
                paddingTop: space[2],
              }}
            >
              <Text variant="title" weight="bold">
                {String(r.rank)}
              </Text>
            </View>
          </View>
        );
      })}
    </Row>
  );

  const data = board.data;
  const meInTop = data?.rows.some((r) => r.userId === myId);

  return (
    <Screen>
      <Text variant="title" weight="bold" style={{ marginTop: space[2] }}>
        {t("competeTitle")}
      </Text>
      <HeroCard style={{ gap: space[3] }}>
        <Row style={{ gap: space[3] }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: radius.md,
              backgroundColor: "rgba(255,255,255,0.18)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="flash" size={24} color={onHero} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="heading" weight="bold">
              {t("liveTitle")}
            </Text>
            <Text variant="caption" style={{ opacity: 0.85 }}>
              {t("liveBody")}
            </Text>
          </View>
        </Row>
        <View style={{ gap: space[2] }}>
          <Button
            title={t("hostLive")}
            icon="people"
            variant="inverse"
            onPress={() => router.push("/live-host")}
          />
          <Button title={t("joinLive")} variant="glass" onPress={() => router.push("/live-join")} />
        </View>
      </HeroCard>
      <Card>
        <Row>
          <IconBadge icon="trophy" tone="highlight" size={44} />
          <View style={{ flex: 1 }}>
            <Text variant="heading" weight="semibold">
              {t("challengeTitle")}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {t("challengeBody")}
            </Text>
          </View>
        </Row>
        <Button
          title={t("challengeCreate")}
          icon="add"
          loading={creating}
          onPress={createChallenge}
        />
        {challengeProblem ? (
          <Text variant="caption" color={c.caution}>
            {challengeProblem}
          </Text>
        ) : null}
        <Row>
          <TextInput
            value={challengeCode}
            onChangeText={(v) =>
              setChallengeCode(
                v
                  .toUpperCase()
                  .replace(/[^A-Z0-9]/g, "")
                  .slice(0, 7),
              )
            }
            autoCapitalize="characters"
            placeholder={t("challengeCode")}
            placeholderTextColor={c.textMuted}
            accessibilityLabel={t("challengeCode")}
            style={{
              flex: 1,
              minHeight: 48,
              borderWidth: 1,
              borderColor: c.border,
              borderRadius: radius.md,
              paddingHorizontal: space[3],
              color: c.text,
              backgroundColor: c.surface,
              letterSpacing: 3,
            }}
          />
          <Button
            title={t("openChallenge")}
            variant="secondary"
            disabled={challengeCode.length !== 7}
            onPress={() => router.push({ pathname: "/challenge", params: { code: challengeCode } })}
          />
        </Row>
        {challenges.data?.length ? (
          <View style={{ gap: space[1] }}>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {t("myChallenges")}
            </Text>
            {challenges.data.slice(0, 5).map((ch) => (
              <Pressable
                key={ch.inviteCode}
                onPress={() =>
                  router.push({ pathname: "/challenge", params: { code: ch.inviteCode } })
                }
                accessibilityRole="button"
                style={{ minHeight: 44, justifyContent: "center" }}
              >
                <Row>
                  <Text style={{ flex: 1 }}>{t("challengeFrom", { name: ch.creator })}</Text>
                  <Text variant="caption" color={ch.open ? c.correct : c.textMuted}>
                    {`${ch.players} · ${ch.inviteCode}`}
                  </Text>
                </Row>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Card>

      <Card>
        <Row>
          <IconBadge icon="people" category="groups" size={44} />
          <View style={{ flex: 1 }}>
            <Text variant="heading" weight="semibold">
              {t("groupsTitle")}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {t("groupsBody")}
            </Text>
          </View>
        </Row>
        {groups.data?.map((g) => (
          <Pressable
            key={g.id}
            onPress={() => router.push({ pathname: "/group", params: { id: g.id } })}
            accessibilityRole="button"
            style={{ minHeight: 48, justifyContent: "center" }}
          >
            <Row>
              <Text weight="medium" style={{ flex: 1 }}>
                {g.name}
              </Text>
              <Text variant="caption" color={c.textMuted}>
                {t("groupMembers", { n: g.members })}
              </Text>
              <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
            </Row>
          </Pressable>
        ))}
        {groups.data?.length === 0 ? (
          <Text variant="caption" color={c.textMuted}>
            {t("noGroups")}
          </Text>
        ) : null}
        <Button
          title={`${t("groupCreate")} / ${t("groupJoin")}`}
          variant="secondary"
          onPress={() => router.push("/groups-new")}
        />
      </Card>

      <Text variant="heading" weight="semibold">
        {t("leaderboards")}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[2] }}
      >
        {PERIODS.map((p) => (
          <Chip
            key={p}
            label={t(`period${p}` as Key)}
            selected={period === p}
            onPress={() => setPeriod(p)}
          />
        ))}
      </ScrollView>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space[2] }}
      >
        {SCOPES.map((s) => (
          <Chip
            key={s}
            label={t(`scope${s}` as Key)}
            selected={scope === s}
            onPress={() => setScope(s)}
          />
        ))}
        {paperId ? (
          <>
            <Chip label={t("myExamOnly")} selected={mine} onPress={() => setMine(true)} />
            <Chip label={t("allExams")} selected={!mine} onPress={() => setMine(false)} />
          </>
        ) : null}
      </ScrollView>

      {data && !data.eligible ? (
        <Card style={{ backgroundColor: c.surfaceMuted }}>
          <Text>{t("guestBoards")}</Text>
          <Button title={t("signIn")} variant="secondary" onPress={() => router.push("/sign-in")} />
        </Card>
      ) : null}

      {board.isPending ? <Loading /> : null}
      {noPlace ? (
        <Message
          title={t("noPlace")}
          icon="location-outline"
          action={t("settings")}
          onAction={() => router.push("/settings")}
        />
      ) : null}
      {board.isError && !noPlace ? (
        <Message
          icon={board.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={board.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => board.refetch()}
        />
      ) : null}

      {data ? (
        <Card style={{ padding: space[2], gap: 0 }}>
          {data.place ? (
            <Text
              variant="caption"
              weight="semibold"
              color={c.textMuted}
              style={{ padding: space[2] }}
            >
              {pick(data.place)}
            </Text>
          ) : null}
          {data.rows.length === 0 ? (
            <Text color={c.textMuted} style={{ padding: space[3] }}>
              {t("emptyBoard")}
            </Text>
          ) : data.rows.length >= 3 ? (
            <>
              {podium(data.rows)}
              <View style={{ height: space[2] }} />
              {data.rows.slice(3).map((r) => row(r, r.userId === myId))}
            </>
          ) : (
            data.rows.map((r) => row(r, r.userId === myId))
          )}
          {data.me && !meInTop ? (
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: c.border,
                marginTop: space[2],
                paddingTop: space[2],
              }}
            >
              {row(
                {
                  rank: data.me.rank,
                  userId: myId ?? "",
                  name: me.data?.profile?.displayName ?? "",
                  district: null,
                  points: data.me.points,
                },
                true,
              )}
            </View>
          ) : null}
          {data.eligible && !data.me ? (
            <Text variant="caption" color={c.textMuted} style={{ padding: space[3] }}>
              {t("notOnBoard")}
            </Text>
          ) : null}
        </Card>
      ) : null}

      {period !== "ALL_TIME" && previous.data?.rows.length ? (
        <Card>
          <Text variant="label" weight="semibold" color={c.textMuted}>
            {t("lastWinners")}
          </Text>
          {previous.data.rows.slice(0, 3).map((r) => row(r, r.userId === myId))}
        </Card>
      ) : null}

      <Text variant="caption" color={c.textMuted}>
        {t("howPoints")}
      </Text>
    </Screen>
  );
}

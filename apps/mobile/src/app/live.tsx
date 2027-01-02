import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ScrollView, Share, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { QuestionView } from "@/components/question-view.tsx";
import { ShareButton } from "@/components/share-card.tsx";
import { Button, Card, Loading, Message, ProgressBar, Row, Text } from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { liveSocket, send, type LivePhase, type LiveSnapshot } from "@/lib/live.ts";
import { useSettings } from "@/lib/settings.ts";
import { showPro } from "@/lib/pro.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { Question } from "@/lib/types.ts";

interface Reveal {
  index: number;
  correctOption: number;
  optionCounts: number[];
  leaders: Array<{ name: string; score: number }>;
}
interface You {
  index: number;
  answered: boolean;
  correct: boolean;
  points: number;
  score: number;
  rank: number;
}

const ERRORS: Record<string, Key> = {
  NOT_FOUND: "liveNotFound",
  FINISHED: "liveEnded",
  FULL: "liveFull",
};
const START_ERRORS: Record<string, Key> = {
  TOO_FEW_QUESTIONS: "liveTooFew",
  TIMEOUT: "liveOffline",
};
/** Nothing heard this long after a phase should have ended: ask the server where the game is. */
const OVERDUE_MS = 3000;
const MEDAL = ["#C9A227", "#9AA3AE", "#B07A4A"];

/**
 * The live game. The server runs it; this screen shows whatever phase the server is in and
 * sends one answer per question. Reconnecting (bad network, app in the background) asks the
 * server for the current picture again.
 */
export default function LiveScreen() {
  const { c, space, radius } = useTheme();
  const { t, pick } = useT();
  const settings = useSettings();
  const { code } = useLocalSearchParams<{ code: string }>();
  const [game, setGame] = useState<LiveSnapshot | null>(null);
  const [problem, setProblem] = useState<Key | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [you, setYou] = useState<You | null>(null);
  const [mine, setMine] = useState<number | null>(null);
  const [progress, setProgress] = useState<{ answered: number; players: number } | null>(null);
  const [podium, setPodium] = useState<Array<{ rank: number; name: string; score: number }> | null>(
    null,
  );
  const [final, setFinal] = useState<{
    rank: number;
    score: number;
    correct: number;
    total: number;
  } | null>(null);
  const [starting, setStarting] = useState(false);
  const [startProblem, setStartProblem] = useState<Key | null>(null);
  const [now, setNow] = useState(Date.now());
  const offset = useRef(0);
  /** How long the current question lasts (for the timer bar). */
  const duration = useRef(1);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  /** Takes over the server's picture, keeping the question on screen while its answer shows. */
  const show = (next: LiveSnapshot) => {
    offset.current = next.serverTime - Date.now();
    setGame((g) =>
      g && next.phase === "reveal" && g.index === next.index
        ? { ...next, question: next.question ?? g.question }
        : next,
    );
    if (next.answered) setMine((m) => m ?? -1);
  };

  // A message can get lost (or the server restart): when a phase is overdue, ask again.
  const sessionId = game?.sessionId;
  const overdue =
    game !== null &&
    ["countdown", "question", "reveal"].includes(game.phase) &&
    now + offset.current > game.endsAt + OVERDUE_MS;
  useEffect(() => {
    if (!overdue || !sessionId) return;
    const ask = async () => {
      const result = await send<LiveSnapshot>("live:sync", { sessionId });
      if (result.ok) show(result.data);
    };
    void ask();
    const timer = setInterval(ask, OVERDUE_MS);
    return () => clearInterval(timer);
  }, [overdue, sessionId]);

  useEffect(() => {
    let active = true;
    let joined: string | null = null;
    const patch = (p: Partial<LiveSnapshot>) => setGame((g) => (g ? { ...g, ...p } : g));
    const sync = (serverTime: number) => (offset.current = serverTime - Date.now());
    async function join() {
      const result = await send<LiveSnapshot>("live:join", { code });
      if (!active) return;
      if (!result.ok) {
        // Basic: the week's quizzes are used up; the Pro sheet explains it.
        if (result.error === "QUIZ_LIMIT") {
          showPro("QUIZ_LIMIT", { limit: "WEEK_TOTAL" });
          router.back();
          return;
        }
        // It ended while we were away: show how it went.
        if (joined && result.error === "FINISHED") {
          const last = await send<LiveSnapshot>("live:sync", { sessionId: joined });
          if (active && last.ok) return show(last.data);
        }
        return setProblem(ERRORS[result.error] ?? "somethingWrong");
      }
      joined = result.data.sessionId;
      show(result.data);
    }
    const handlers: Record<string, (payload: never) => void> = {
      "live:players": (p: { players: LiveSnapshot["players"] }) => patch({ players: p.players }),
      "live:countdown": (p: { endsAt: number; serverTime: number; total: number }) => {
        sync(p.serverTime);
        patch({ phase: "countdown", endsAt: p.endsAt, total: p.total });
      },
      "live:question": (p: {
        index: number;
        total: number;
        endsAt: number;
        serverTime: number;
        question: LiveSnapshot["question"];
      }) => {
        sync(p.serverTime);
        duration.current = Math.max(1, p.endsAt - p.serverTime);
        setMine(null);
        setReveal(null);
        setYou(null);
        setProgress(null);
        patch({
          phase: "question",
          index: p.index,
          total: p.total,
          endsAt: p.endsAt,
          question: p.question,
        });
      },
      "live:progress": (p: { answered: number; players: number }) => setProgress(p),
      "live:reveal": (p: Reveal & { endsAt: number; serverTime: number }) => {
        sync(p.serverTime);
        setReveal(p);
        patch({ phase: "reveal", endsAt: p.endsAt, leaders: p.leaders });
      },
      "live:you": (p: You) => setYou(p),
      "live:podium": (p: { ranks: Array<{ rank: number; name: string; score: number }> }) => {
        setPodium(p.ranks);
        patch({ phase: "finished" });
      },
      "live:final": (p: { rank: number; score: number; correct: number; total: number }) =>
        setFinal(p),
      "live:cancelled": () => patch({ phase: "cancelled" }),
    };
    let detach = () => undefined as void;
    liveSocket().then((socket) => {
      if (!active) return;
      for (const [event, fn] of Object.entries(handlers)) socket.on(event, fn as never);
      socket.on("connect", join); // reconnects resync
      if (socket.connected) join();
      detach = () => {
        for (const [event, fn] of Object.entries(handlers)) socket.off(event, fn as never);
        socket.off("connect", join);
      };
    });
    return () => {
      active = false;
      detach();
    };
  }, [code]);

  if (problem) {
    return (
      <SafeAreaView
        style={{
          flex: 1,
          backgroundColor: c.background,
          padding: space[4],
          justifyContent: "center",
        }}
      >
        <Message
          title={t(problem)}
          icon="alert-circle-outline"
          action={t("liveHome")}
          onAction={() => router.replace("/quizzes")}
        />
      </SafeAreaView>
    );
  }
  if (!game) return <Loading />;

  const remaining = Math.max(0, game.endsAt - (now + offset.current));
  const phase: LivePhase = game.phase;

  async function answer(option: number) {
    if (!game || mine !== null || phase !== "question") return;
    setMine(option);
    await send("live:answer", { sessionId: game.sessionId, index: game.index, option });
  }

  async function start() {
    if (!game) return;
    setStarting(true);
    setStartProblem(null);
    const result = await send("live:start", { sessionId: game.sessionId });
    setStarting(false);
    // Already started (a second tap, or a slow reply): the countdown is on its way.
    if (!result.ok && result.error !== "NOT_IN_LOBBY")
      setStartProblem(START_ERRORS[result.error] ?? "somethingWrong");
  }

  const header = (
    <Row
      style={{
        paddingHorizontal: space[4],
        paddingVertical: space[2],
        borderBottomWidth: 1,
        borderBottomColor: c.border,
      }}
    >
      <Ionicons name="flash" size={18} color={c.accent} />
      <Text weight="semibold" style={{ flex: 1 }}>
        {t("liveTitle")} · {game.sessionId ? code : ""}
      </Text>
      {phase === "question" || phase === "reveal" ? (
        <Text variant="label" weight="semibold" color={c.textMuted}>
          {t("questionOf", { n: game.index + 1, total: game.total })}
        </Text>
      ) : null}
    </Row>
  );

  let body: React.ReactNode = null;
  if (phase === "lobby") {
    body = (
      <>
        <Card style={{ alignItems: "center", paddingVertical: space[6] }}>
          <Text variant="caption" color={c.textMuted}>
            {t("liveCode")}
          </Text>
          <Text variant="display" weight="bold" style={{ letterSpacing: 6 }}>
            {code}
          </Text>
          <Button
            title={t("liveShare")}
            variant="secondary"
            icon="share-social-outline"
            onPress={() => Share.share({ message: t("liveShareText", { code }) })}
          />
        </Card>
        <Card>
          <Text variant="caption" weight="semibold" color={c.textMuted}>
            {t("liveAbout")}
          </Text>
          {game.about ? (
            <Text weight="bold">
              {[
                pick(game.about.exam),
                game.about.focus ? pick(game.about.focus) : t("liveAllSubjects"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
          <Text color={c.textMuted}>
            {t("liveRules", { n: game.total, s: game.perQuestionSec })}
          </Text>
        </Card>
        <Text variant="heading" weight="semibold">
          {t("livePlayers", { n: game.players.length })}
        </Text>
        <Row style={{ flexWrap: "wrap" }}>
          {game.players.map((p) => (
            <View
              key={p.userId}
              style={{
                backgroundColor: c.surfaceMuted,
                borderRadius: radius.pill,
                paddingHorizontal: space[3],
                paddingVertical: space[1],
              }}
            >
              <Text weight="medium">{p.name}</Text>
            </View>
          ))}
        </Row>
        {game.isHost ? (
          <>
            {startProblem ? <Message title={t(startProblem)} icon="alert-circle-outline" /> : null}
            <Button title={t("liveStart")} icon="play" loading={starting} onPress={start} />
          </>
        ) : (
          <Text color={c.textMuted}>{t("liveWaiting")}</Text>
        )}
      </>
    );
  } else if (phase === "countdown") {
    body = (
      <View style={{ alignItems: "center", paddingVertical: space[12], gap: space[2] }}>
        <Text variant="heading" weight="semibold">
          {t("liveGetReady")}
        </Text>
        <Text variant="display" weight="bold" style={{ fontSize: 64, lineHeight: 72 }}>
          {String(Math.max(1, Math.ceil(remaining / 1000)))}
        </Text>
      </View>
    );
  } else if ((phase === "question" || phase === "reveal") && game.question) {
    body = (
      <>
        {phase === "question" ? (
          <Row>
            <View style={{ flex: 1 }}>
              <ProgressBar
                value={remaining / duration.current}
                color={remaining < 5000 ? c.wrong : c.accent}
              />
            </View>
            <Text weight="bold" color={remaining < 5000 ? c.wrong : c.text}>
              {String(Math.ceil(remaining / 1000))}
            </Text>
          </Row>
        ) : null}
        <QuestionView
          question={{ ...game.question, correctOption: reveal?.correctOption ?? -1 } as Question}
          lang={settings.questionLanguage}
          bilingual={settings.showBilingual}
          selected={mine !== null && mine >= 0 ? mine : null}
          revealed={phase === "reveal"}
          onSelect={answer}
        />
        {phase === "question" && mine !== null ? (
          <Text color={c.textMuted}>
            {t("liveAnswered", {
              a: progress?.answered ?? 1,
              p: progress?.players ?? game.players.length,
            })}
          </Text>
        ) : null}
        {phase === "reveal" && you ? (
          <Card
            style={{
              backgroundColor: you.correct ? c.correctSurface : c.wrongSurface,
              borderColor: "transparent",
            }}
          >
            <Text variant="heading" weight="bold" color={you.correct ? c.correct : c.wrong}>
              {you.correct
                ? t("liveCorrect", { n: you.points })
                : you.answered
                  ? t("liveWrong")
                  : t("liveNoAnswer")}
            </Text>
            <Text>{t("liveYourScore", { score: you.score, rank: you.rank })}</Text>
          </Card>
        ) : null}
        {phase === "reveal" && reveal ? (
          <Card>
            <Text variant="label" weight="semibold" color={c.textMuted}>
              {t("liveTop")}
            </Text>
            {reveal.leaders.map((l, i) => (
              <Row key={`${i}-${l.name}`} style={{ justifyContent: "space-between" }}>
                <Text weight={i === 0 ? "bold" : "regular"}>{`${i + 1}. ${l.name}`}</Text>
                <Text weight="semibold">{String(l.score)}</Text>
              </Row>
            ))}
          </Card>
        ) : null}
      </>
    );
  } else if (phase === "finished") {
    body = (
      <>
        <Text variant="title" weight="bold" style={{ textAlign: "center" }}>
          {t("liveFinal")}
        </Text>
        {final ? (
          <Card style={{ alignItems: "center" }}>
            <Text weight="semibold" style={{ textAlign: "center" }}>
              {t("liveYouFinished", final)}
            </Text>
            <ShareButton data={{ kind: "live", ...final }} />
          </Card>
        ) : null}
        <Card>
          {(podium ?? game.leaders.map((l, i) => ({ rank: i + 1, ...l }))).map((r) => (
            <Row key={`${r.rank}-${r.name}`} style={{ minHeight: 44 }}>
              {r.rank <= 3 ? (
                <Ionicons name="medal" size={22} color={MEDAL[r.rank - 1]} />
              ) : (
                <Text color={c.textMuted}>{String(r.rank)}</Text>
              )}
              <Text weight={r.rank === 1 ? "bold" : "medium"} style={{ flex: 1 }}>
                {r.name}
              </Text>
              <Text weight="semibold">{String(r.score)}</Text>
            </Row>
          ))}
        </Card>
        <Button title={t("liveHome")} onPress={() => router.replace("/quizzes")} />
      </>
    );
  } else if (phase === "cancelled") {
    body = (
      <Message
        title={t("liveCancelled")}
        action={t("liveHome")}
        onAction={() => router.replace("/quizzes")}
      />
    );
  }

  return (
    <SafeAreaView edges={["top", "bottom"]} style={{ flex: 1, backgroundColor: c.background }}>
      {header}
      <ScrollView
        contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[10] }}
      >
        {body}
      </ScrollView>
    </SafeAreaView>
  );
}

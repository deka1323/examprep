import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";

import {
  Button,
  Card,
  Chip,
  IconButton,
  Loading,
  Message,
  Row,
  Screen,
  Text,
} from "@/components/ui.tsx";
import { useT, type Key } from "@/i18n/index.ts";
import { api } from "@/lib/api.ts";
import {
  buy,
  manageSubscriptions,
  restorePurchases,
  storeBilling,
  storePrices,
  useCheckout,
} from "@/lib/billing.ts";
import { when } from "@/lib/format.ts";
import { usePrimaryPaper } from "@/lib/paper.ts";
import { useTheme } from "@/lib/theme.tsx";
import type { PlansView, PlanView, Tier, TierLimits } from "@/lib/types.ts";

const TIERS: Tier[] = ["FREE", "BASIC", "PRO"];
const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * The paywall: one clear comparison, honest prices in ₹ (Play's own, with any offer shown), and
 * never in the middle of a quiz. Opened from Me, from a locked test or when the free day's
 * questions run out.
 */
export default function PlansScreen() {
  const { c, space, radius } = useTheme();
  const { t, lang, pick } = useT();
  const queryClient = useQueryClient();
  const { reason } = useLocalSearchParams<{ reason?: string }>();
  const paperId = usePrimaryPaper();
  const checkout = useCheckout();
  const [notice, setNotice] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const plans = useQuery({
    queryKey: ["plans"],
    queryFn: () => api<PlansView>(`/plans${paperId ? `?paperId=${paperId}` : ""}`),
    staleTime: 0,
  });
  const data = plans.data;
  const prices = useQuery({
    queryKey: ["store-prices", data?.plans.map((p) => p.id).join()],
    queryFn: () => storePrices(data!.plans),
    enabled: storeBilling && Boolean(data?.plans.length),
    staleTime: 10 * 60_000,
  });

  // Start each visit fresh; a finished purchase shows its confirmation once.
  useEffect(() => () => useCheckout.getState().set("idle"), []);

  const busy = checkout.status === "buying" || checkout.status === "verifying";
  const current = data?.current;
  const paid = current && current.tier !== "FREE";
  const until = current?.grants.reduce<string | null>(
    (latest, g) => (!latest || g.endsAt > latest ? g.endsAt : latest),
    null,
  );

  function cell(limits: TierLimits, row: "questions" | "tests" | "ads") {
    if (row === "questions")
      return limits.dailyQuestions === null ? t("plansUnlimited") : String(limits.dailyQuestions);
    const yes = row === "tests" ? limits.paidTests : !limits.ads;
    return yes ? "✓" : "–";
  }

  function PlanCard({ plan }: { plan: PlanView }) {
    const price = prices.data?.[plan.id];
    const offer = plan.offers[0];
    const needsPaper = plan.scope === "SINGLE_EXAM" && !plan.examPaperId && !paperId;
    const highlight = plan.tier === "PRO";
    return (
      <Card
        style={{
          borderColor: highlight ? c.accent : c.border,
          borderWidth: highlight ? 2 : 1,
          gap: space[3],
        }}
      >
        <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="heading" weight="bold">
              {pick({ nameEn: plan.nameEn, nameAs: plan.nameAs })}
            </Text>
            <Text variant="caption" color={c.textMuted}>
              {plan.billing === "EXAM_PASS"
                ? t("plansExamPass")
                : plan.scope === "ALL_EXAMS"
                  ? t("plansAllExams")
                  : t("plansOneExam")}
            </Text>
          </View>
          <Chip label={t(`tier${plan.tier}` as Key)} tone={highlight ? "accent" : "neutral"} />
        </Row>
        <View style={{ gap: 2 }}>
          {price?.introPrice ? (
            <Text
              variant="caption"
              color={c.textMuted}
              style={{ textDecorationLine: "line-through" }}
            >
              {price.price}
            </Text>
          ) : null}
          <Text variant="title" weight="bold">
            {price ? (price.introPrice ?? price.price) : rupees(plan.displayPricePaise)}
          </Text>
          {offer ? (
            <Chip
              label={
                (lang === "as" && offer.labelAs ? offer.labelAs : offer.labelEn) +
                (offer.discountPct ? ` · −${offer.discountPct}%` : "")
              }
              tone="good"
            />
          ) : null}
        </View>
        {plan.features.map((f) => (
          <Row key={f.en} style={{ alignItems: "flex-start" }}>
            <Ionicons name="checkmark-circle" size={18} color={c.correct} />
            <Text style={{ flex: 1 }}>{lang === "as" && f.as ? f.as : f.en}</Text>
          </Row>
        ))}
        {storeBilling && data?.canBuy ? (
          needsPaper ? (
            <Text variant="caption" color={c.caution}>
              {t("plansChoosePaper")}
            </Text>
          ) : (
            <Button
              title={t("plansBuy", { name: pick({ nameEn: plan.nameEn, nameAs: plan.nameAs }) })}
              variant={highlight ? "primary" : "secondary"}
              disabled={busy || prices.isPending}
              onPress={() =>
                buy(
                  plan,
                  price,
                  data.accountId,
                  plan.examPaperId ?? (plan.scope === "SINGLE_EXAM" ? paperId : null),
                )
              }
            />
          )
        ) : null}
      </Card>
    );
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <Row>
        <IconButton
          icon="close"
          label={t("close")}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))}
        />
        <Text variant="title" weight="bold" style={{ flex: 1 }}>
          {t("plansTitle")}
        </Text>
      </Row>

      {reason === "DAILY_LIMIT" || reason === "LOCKED" ? (
        <Card style={{ backgroundColor: c.cautionSurface, borderColor: c.cautionSurface }}>
          <Row style={{ alignItems: "flex-start" }}>
            <Ionicons
              name={reason === "LOCKED" ? "lock-closed-outline" : "hourglass-outline"}
              size={20}
              color={c.caution}
            />
            <Text color={c.caution} style={{ flex: 1 }}>
              {reason === "LOCKED"
                ? t("plansLockedReason")
                : t("plansLimitReason", { n: data?.tiers.FREE.dailyQuestions ?? "" })}
            </Text>
          </Row>
        </Card>
      ) : null}

      {plans.isPending ? <Loading /> : null}
      {plans.isError ? (
        <Message title={t("somethingWrong")} action={t("retry")} onAction={() => plans.refetch()} />
      ) : null}

      {data ? (
        <>
          {paid ? (
            <Card>
              <Row>
                <Ionicons name="star" size={22} color={c.accent} />
                <View style={{ flex: 1 }}>
                  <Text weight="semibold">
                    {t("plansCurrent", { tier: t(`tier${current!.tier}` as Key) })}
                  </Text>
                  {until ? (
                    <Text variant="caption" color={c.textMuted}>
                      {t("plansUntil", { date: when(until, lang) })}
                    </Text>
                  ) : null}
                </View>
              </Row>
              {storeBilling ? (
                <Button
                  title={t("plansManage")}
                  variant="ghost"
                  onPress={() => manageSubscriptions().catch(() => undefined)}
                />
              ) : null}
            </Card>
          ) : null}

          {/* One clear comparison of what each tier gives. */}
          <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
            <Row style={{ backgroundColor: c.surfaceMuted, padding: space[3], gap: 0 }}>
              <View style={{ flex: 1.6 }} />
              {TIERS.map((tier) => (
                <Text
                  key={tier}
                  weight="bold"
                  color={tier === current?.tier ? c.accent : c.text}
                  style={{ flex: 1, textAlign: "center" }}
                >
                  {t(`tier${tier}` as Key)}
                </Text>
              ))}
            </Row>
            {(
              [
                ["questions", "plansRowQuestions"],
                ["tests", "plansRowTests"],
                ["ads", "plansRowNoAds"],
              ] as const
            ).map(([row, label]) => (
              <Row
                key={row}
                style={{
                  paddingHorizontal: space[3],
                  paddingVertical: space[3],
                  gap: 0,
                  borderTopWidth: 1,
                  borderColor: c.border,
                }}
              >
                <Text variant="caption" style={{ flex: 1.6 }}>
                  {t(label)}
                </Text>
                {TIERS.map((tier) => (
                  <Text
                    key={tier}
                    weight="semibold"
                    color={cell(data.tiers[tier], row) === "–" ? c.textMuted : c.text}
                    style={{ flex: 1, textAlign: "center" }}
                  >
                    {cell(data.tiers[tier], row)}
                  </Text>
                ))}
              </Row>
            ))}
          </Card>

          {checkout.status === "verifying" ? (
            <Card>
              <Row>
                <ActivityIndicator color={c.accent} />
                <Text>{t("plansVerifying")}</Text>
              </Row>
            </Card>
          ) : null}
          {checkout.status === "done" ? (
            <Card style={{ backgroundColor: c.correctSurface, borderColor: c.correctSurface }}>
              <Text weight="semibold" color={c.correct}>
                {t("plansDone")}
              </Text>
            </Card>
          ) : null}
          {checkout.status === "failed" ? (
            <Card style={{ backgroundColor: c.wrongSurface, borderColor: c.wrongSurface }}>
              <Text color={c.wrong}>{t("plansFailed")}</Text>
            </Card>
          ) : null}

          {!data.canBuy ? (
            <Card>
              <Text>{t("plansSignIn")}</Text>
              <Button title={t("signIn")} onPress={() => router.push("/sign-in")} />
            </Card>
          ) : null}
          {!storeBilling ? (
            <Text color={c.textMuted} style={{ textAlign: "center" }}>
              {t("plansWebOnly")}
            </Text>
          ) : null}

          {data.plans.length === 0 ? <Message title={t("plansNone")} /> : null}
          {data.plans.map((plan) => (
            <PlanCard key={plan.id} plan={plan} />
          ))}

          {storeBilling && data.canBuy ? (
            <Button
              title={t("plansRestore")}
              variant="ghost"
              loading={restoring}
              onPress={async () => {
                setRestoring(true);
                try {
                  const n = await restorePurchases(queryClient);
                  setNotice(t("plansRestored", { n }));
                } catch {
                  setNotice(t("somethingWrong"));
                } finally {
                  setRestoring(false);
                }
              }}
            />
          ) : null}
          {notice ? (
            <Text color={c.textMuted} style={{ textAlign: "center" }}>
              {notice}
            </Text>
          ) : null}
          <Text
            variant="caption"
            color={c.textMuted}
            style={{ textAlign: "center", paddingHorizontal: space[2], borderRadius: radius.sm }}
          >
            {t("plansNote")}
          </Text>
        </>
      ) : null}
    </Screen>
  );
}

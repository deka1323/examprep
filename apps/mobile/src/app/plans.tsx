import { Ionicons } from "@expo/vector-icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, TextInput, View } from "react-native";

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
import { api, ApiError } from "@/lib/api.ts";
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
import { fontFamily, useTheme } from "@/lib/theme.tsx";
import type { PlansView, PlanView, Tier, TierLimits } from "@/lib/types.ts";

/** The two plans compared: Basic (the free tier) and Pro. */
const TIERS = ["FREE", "PRO"] as const;
type Row = readonly [string, Key, (l: TierLimits) => string | boolean];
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
  const { code: linkCode } = useLocalSearchParams<{ code?: string }>();
  const paperId = usePrimaryPaper();
  const checkout = useCheckout();
  const [notice, setNotice] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [codeInput, setCodeInput] = useState(linkCode ?? "");
  // An offer code the student applied: the server prices the plans with it (?code=).
  const [appliedCode, setAppliedCode] = useState<string | null>(null);
  const [codeNote, setCodeNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [redeeming, setRedeeming] = useState(false);

  const plans = useQuery({
    queryKey: ["plans", paperId ?? null, appliedCode],
    queryFn: () => {
      const query = new URLSearchParams();
      if (paperId) query.set("paperId", paperId);
      if (appliedCode) query.set("code", appliedCode);
      const qs = query.toString();
      return api<PlansView>(`/plans${qs ? `?${qs}` : ""}`);
    },
    staleTime: 0,
  });
  const data = plans.data;
  const prices = useQuery({
    queryKey: [
      "store-prices",
      data?.plans.map((p) => `${p.id}:${p.deal?.playOfferId ?? ""}`).join(),
    ],
    queryFn: () => storePrices(data!.plans),
    enabled: storeBilling && Boolean(data?.plans.length),
    staleTime: 10 * 60_000,
  });

  async function redeem(code: string) {
    if (!code.trim()) return;
    setRedeeming(true);
    setCodeNote(null);
    try {
      const result = await api<
        | { kind: "FREE_DAYS"; tier: Tier; days: number }
        | {
            kind: "PLAY_OFFER";
            code: string;
            planId: string;
            playOfferId: string;
            label: { en: string; as: string | null };
            discountPct: number | null;
          }
        | { kind: "CREATOR"; code: string; creator: { name: string } }
      >("/coupons/redeem", { method: "POST", body: { code } });
      if (result.kind === "FREE_DAYS") {
        setCodeNote({
          ok: true,
          text: t("couponFreeDays", { tier: t(`tier${result.tier}` as Key), days: result.days }),
        });
        setCodeInput("");
        await queryClient.invalidateQueries();
      } else if (result.kind === "CREATOR") {
        // The creator's price (if they have one) now comes with the plans themselves.
        setCodeNote({ ok: true, text: t("creatorApplied", { name: result.creator.name }) });
        setCodeInput("");
        await queryClient.invalidateQueries({ queryKey: ["plans"] });
      } else {
        const label =
          (lang === "as" && result.label.as ? result.label.as : result.label.en) +
          (result.discountPct ? ` · −${result.discountPct}%` : "");
        setAppliedCode(result.code);
        setCodeNote({
          ok: true,
          text: storeBilling ? t("couponOffer", { label }) : t("couponOfferNoStore"),
        });
      }
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      const key = (
        {
          NOT_FOUND: "couponNOT_FOUND",
          NOT_STARTED: "couponEXPIRED",
          EXPIRED: "couponEXPIRED",
          USED_UP: "couponUSED_UP",
          ALREADY_USED: "couponALREADY_USED",
          NOT_ELIGIBLE: "couponNOT_ELIGIBLE",
          TOO_MANY_TRIES: "couponTOO_MANY_TRIES",
          CODE_LIMIT: "couponCODE_LIMIT",
          OWN_CODE: "couponOWN_CODE",
          CREATOR_LOCKED: "couponCREATOR_LOCKED",
          SIGN_IN_REQUIRED: "plansSignIn",
        } as Record<string, Key>
      )[code];
      setCodeNote({ ok: false, text: t(key ?? "somethingWrong") });
    } finally {
      setRedeeming(false);
    }
  }

  // A link into the paywall (jagoron://plans?code=…) applies its code once the plans are in.
  const loaded = Boolean(data);
  useEffect(() => {
    if (linkCode && loaded) redeem(linkCode).catch(() => undefined);
  }, [linkCode, loaded]);

  // Start each visit fresh; a finished purchase shows its confirmation once.
  useEffect(() => () => useCheckout.getState().set("idle"), []);

  const busy = checkout.status === "buying" || checkout.status === "verifying";
  const current = data?.current;
  const paid = current && current.tier !== "FREE";
  const until = current?.grants.reduce<string | null>(
    (latest, g) => (!latest || g.endsAt > latest ? g.endsAt : latest),
    null,
  );

  const rows: Row[] = [
    [
      "daily",
      "plansRowQuestions",
      (l) => (l.dailyQuestions === null ? t("plansUnlimited") : String(l.dailyQuestions)),
    ],
    ["pyq", "plansRowPyq", () => true],
    ["fitness", "plansRowFitness", () => true],
    ["study", "plansRowStudy", (l) => (l.studyOneTopic ? t("plansOnePerSubject") : t("plansAll"))],
    ["notes", "plansRowNotes", (l) => (l.notesOneSubject ? t("plansOneSubject") : t("plansAll"))],
    ["mock", "plansRowTests", (l) => l.mockTests],
    ["progress", "plansRowProgress", (l) => l.progress],
    [
      "quiz",
      "plansRowQuizzes",
      (l) =>
        l.quizzesPerWeek === null
          ? t("plansUnlimited")
          : t("plansQuizzesWeek", { n: l.quizzesPerWeek }),
    ],
    ["ads", "plansRowNoAds", (l) => !l.ads],
  ];
  const cell = (value: string | boolean) => (value === true ? "✓" : value === false ? "–" : value);

  function PlanCard({ plan }: { plan: PlanView }) {
    const price = prices.data?.[plan.id];
    const deal = plan.deal;
    const discounted = deal && deal.pricePaise < deal.regularPaise ? deal : null;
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
          {price?.introPrice || (!price && discounted) ? (
            <Text
              variant="caption"
              color={c.textMuted}
              style={{ textDecorationLine: "line-through" }}
            >
              {price ? price.price : rupees(discounted!.regularPaise)}
            </Text>
          ) : null}
          <Text variant="title" weight="bold">
            {price
              ? (price.introPrice ?? price.price)
              : rupees(deal?.pricePaise ?? plan.displayPricePaise)}
          </Text>
          {plan.billing === "EXAM_PASS" && data ? (
            <Text variant="caption" color={c.textMuted}>
              {t("plansValidTill", { date: when(data.passEndsOn, lang) })}
            </Text>
          ) : null}
          {discounted ? (
            <Row style={{ flexWrap: "wrap", gap: space[1] }}>
              {discounted.parts.map((part) => (
                <Chip
                  key={part.type}
                  label={`${lang === "as" && part.label.as ? part.label.as : part.label.en} · −${rupees(part.discountPaise)}`}
                  tone="good"
                />
              ))}
            </Row>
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
                  deal?.couponCode ?? null,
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
              {storeBilling && data.plans.some((p) => p.billing === "SUBSCRIPTION") ? (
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
                  color={tier === "PRO" ? c.accent : c.text}
                  style={{ flex: 1, textAlign: "center" }}
                >
                  {t(tier === "FREE" ? "tierBasicFree" : "tierPRO")}
                </Text>
              ))}
            </Row>
            {rows.map(([row, label, value]) => (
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
                {TIERS.map((tier) => {
                  const shown = cell(value(data.tiers[tier]));
                  if (shown === "–") {
                    // Not in this plan: a red cross (the screen reader still hears "not included").
                    return (
                      <View
                        key={tier}
                        style={{ flex: 1, alignItems: "center" }}
                        accessible
                        accessibilityLabel={t("plansNotIncluded")}
                      >
                        <Ionicons name="close" size={20} color={c.wrong} />
                      </View>
                    );
                  }
                  return (
                    <Text
                      key={tier}
                      variant={shown.length > 2 ? "caption" : "body"}
                      weight="semibold"
                      color={tier === "PRO" ? c.accent : c.text}
                      style={{ flex: 1, textAlign: "center" }}
                    >
                      {shown}
                    </Text>
                  );
                })}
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

          <Card>
            <Text weight="semibold">{t("couponTitle")}</Text>
            <Row>
              <TextInput
                value={codeInput}
                onChangeText={(v) => setCodeInput(v.toUpperCase().replace(/\s+/g, "").slice(0, 24))}
                placeholder={t("couponPlaceholder")}
                placeholderTextColor={c.textMuted}
                autoCapitalize="characters"
                autoCorrect={false}
                accessibilityLabel={t("couponTitle")}
                onSubmitEditing={() => redeem(codeInput)}
                style={{
                  flex: 1,
                  minHeight: 48,
                  borderWidth: 1,
                  borderColor: c.border,
                  borderRadius: radius.md,
                  paddingHorizontal: space[3],
                  fontSize: 16,
                  color: c.text,
                  backgroundColor: c.surface,
                  fontFamily: fontFamily.en.medium,
                  letterSpacing: 1,
                }}
              />
              <Button
                title={t("couponApply")}
                variant="secondary"
                loading={redeeming}
                disabled={!codeInput.trim()}
                onPress={() => redeem(codeInput)}
              />
            </Row>
            {codeNote ? (
              <Text color={codeNote.ok ? c.correct : c.wrong}>{codeNote.text}</Text>
            ) : null}
            {appliedCode && data.couponProblem ? (
              <Text color={c.caution}>
                {t(
                  (
                    {
                      EXPIRED: "couponEXPIRED",
                      NOT_STARTED: "couponEXPIRED",
                      USED_UP: "couponUSED_UP",
                      ALREADY_USED: "couponALREADY_USED",
                      NOT_ELIGIBLE: "couponNOT_ELIGIBLE",
                      CODE_LIMIT: "couponCODE_LIMIT",
                    } as Record<string, Key>
                  )[data.couponProblem] ?? "couponNOT_FOUND",
                )}
              </Text>
            ) : null}
            {data.creator ? (
              <Text variant="caption" color={c.textMuted}>
                {t("creatorSupporting", { name: data.creator.name })}
              </Text>
            ) : null}
          </Card>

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
          <Row style={{ justifyContent: "center", flexWrap: "wrap", gap: space[1] }}>
            {(
              [
                ["faq", "legalFaq"],
                ["refund", "legalRefund"],
                ["terms", "legalTerms"],
                ["privacy", "legalPrivacy"],
              ] as const
            ).map(([doc, label]) => (
              <Button
                key={doc}
                title={t(label)}
                variant="ghost"
                onPress={() => router.push({ pathname: "/legal/[doc]", params: { doc } })}
              />
            ))}
          </Row>
        </>
      ) : null}
    </Screen>
  );
}

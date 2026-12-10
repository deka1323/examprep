import { useQuery } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";

import { Rise, Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ReviewList, type ReviewItem } from "@/components/review-list.tsx";
import { Button, Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { api, Offline } from "@/lib/api.ts";
import { openSession } from "@/lib/start.ts";

type Filter = "revise" | "right" | "all";
/** Questions in one "practise again" set. */
const SET_SIZE = 10;

/** Not surely known: answered wrong, skipped, or right but marked as a guess. */
const toRevise = (i: ReviewItem) => i.correct !== true || Boolean(i.guessed);

/**
 * Revision for one subject or topic: every question the student has attempted there (in Study,
 * daily practice or anywhere else), wrong ones first. Each opens with the answer and the
 * explanation, and "Practise again" turns the list into a fresh attempt.
 */
export default function ReviseScreen() {
  const { t } = useT();
  const params = useLocalSearchParams<{
    papers: string;
    subjectId?: string;
    topicId?: string;
    title?: string;
  }>();
  const scope = params.topicId ? `topicId=${params.topicId}` : `subjectId=${params.subjectId}`;
  const revision = useQuery({
    queryKey: ["study-revision", params.papers, scope],
    queryFn: () => api<{ items: ReviewItem[] }>(`/study/revision?papers=${params.papers}&${scope}`),
  });
  const items = revision.data?.items ?? [];
  const weak = items.filter(toRevise);
  const right = items.filter((i) => !toRevise(i));
  const [chosen, setChosen] = useState<Filter | null>(null);
  // Start on what needs revising, unless there is nothing there.
  const filter: Filter = chosen ?? (weak.length || !items.length ? "revise" : "all");
  const shown = filter === "revise" ? weak : filter === "right" ? right : items;
  const papers = params.papers.split(",").filter(Boolean);

  function practise() {
    openSession({
      kind: "REVISION",
      title: params.title ?? t("reviseToRevise"),
      questions: shown.slice(0, SET_SIZE).map((i) => i.question),
      examPaperId: papers.length === 1 ? papers[0] : null,
      subjectId: params.subjectId ?? null,
      topicId: params.topicId ?? null,
    });
  }

  return (
    <Screen backdrop="teal">
      <PageHeader
        title={params.title ?? t("reviseToRevise")}
        subtitle={revision.data ? t("reviseSubtitle", { n: items.length }) : undefined}
      />
      {items.length ? (
        <Rise index={0}>
          <Segmented
            options={[
              { value: "revise", label: `${t("reviseToRevise")} · ${weak.length}` },
              { value: "right", label: `${t("reviewRight")} · ${right.length}` },
              { value: "all", label: `${t("reviewAll")} · ${items.length}` },
            ]}
            value={filter}
            onChange={setChosen}
          />
        </Rise>
      ) : null}
      {shown.length ? (
        <Rise index={1}>
          <Button
            title={t("revisePractise", { n: Math.min(shown.length, SET_SIZE) })}
            icon="refresh"
            onPress={practise}
          />
        </Rise>
      ) : null}
      {revision.isPending ? <Loading /> : null}
      {revision.isError ? (
        <Message
          icon={
            revision.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"
          }
          title={revision.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => revision.refetch()}
        />
      ) : null}
      {revision.data ? (
        <ReviewList
          items={shown}
          listKey={filter}
          startIndex={2}
          empty={{
            text: items.length ? t("reviewNone") : t("reviseEmpty"),
            done: items.length > 0,
          }}
        />
      ) : null}
    </Screen>
  );
}

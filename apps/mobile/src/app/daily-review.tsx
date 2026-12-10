import { useState } from "react";

import { Rise, Segmented } from "@/components/motion.tsx";
import { PageHeader } from "@/components/page-header.tsx";
import { ReviewList } from "@/components/review-list.tsx";
import { Loading, Message, Screen } from "@/components/ui.tsx";
import { useT } from "@/i18n/index.ts";
import { Offline } from "@/lib/api.ts";
import { useDailyReview } from "@/lib/daily.ts";

type Filter = "all" | "right" | "wrong";

/**
 * Today's daily practice once more: every question answered, with the key and explanation.
 * A shortcut; revision by subject and topic lives in Study.
 */
export default function DailyReviewScreen() {
  const { t } = useT();
  const review = useDailyReview();
  const [filter, setFilter] = useState<Filter>("all");
  const items = review.data?.items ?? [];
  const right = items.filter((i) => i.correct === true);
  const wrong = items.filter((i) => i.correct === false);
  const shown = filter === "right" ? right : filter === "wrong" ? wrong : items;

  return (
    <Screen backdrop="teal">
      <PageHeader title={t("reviewTitle")} />
      <Rise index={0}>
        <Segmented
          options={[
            { value: "all", label: `${t("reviewAll")} · ${items.length}` },
            { value: "right", label: `${t("reviewRight")} · ${right.length}` },
            { value: "wrong", label: `${t("reviewWrong")} · ${wrong.length}` },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </Rise>
      {review.isPending ? <Loading /> : null}
      {review.isError ? (
        <Message
          icon={review.error instanceof Offline ? "cloud-offline-outline" : "alert-circle-outline"}
          title={review.error instanceof Offline ? t("offline") : t("somethingWrong")}
          action={t("retry")}
          onAction={() => review.refetch()}
        />
      ) : null}
      {review.data ? (
        <ReviewList
          items={shown}
          listKey={filter}
          empty={{
            text: items.length ? t("reviewNone") : t("reviewEmpty"),
            done: items.length > 0,
          }}
        />
      ) : null}
    </Screen>
  );
}

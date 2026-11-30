import type { Metadata } from "next";
import LetterTest from "@/components/jobs/letter-test";
import OutboxView, { type OutItem, type ReplyItem } from "@/components/jobs/outbox-view";
import { shapeCounts } from "@/lib/apply/outbox";
import { currentUserId } from "@/lib/jobs/profile";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Outbox · Sales CRM", robots: { index: false } };

export default async function OutboxPage() {
  const supabase = await createSupabaseServerClient();
  const userId = await currentUserId();
  const [out, replies, account, counts] = await Promise.all([
    supabase
      .from("applications_outbox")
      .select("id, job_id, parent_id, kind, to_email, subject, body, status, send_after, sent_at, error, ai_note, auto, job_posts(title, company)")
      .eq("user_id", userId)
      .neq("kind", "test")
      .order("created_at", { ascending: false })
      .limit(400),
    supabase
      .from("application_replies")
      .select("id, job_id, outbox_id, from_email, subject, received_at, snippet, suggested_stage, confirmed")
      .eq("user_id", userId)
      .order("received_at", { ascending: false })
      .limit(200),
    supabase.from("mail_accounts").select("email, last_checked_at").eq("user_id", userId).maybeSingle(),
    userId ? shapeCounts(supabase as never, userId) : null,
  ]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[44em] flex-col gap-8 px-4 py-8 md:px-8">
        <a
          href="/applications"
          className="text-soft hover:text-foreground focus-visible:ring-ring -mb-4 self-start rounded text-[14px] underline-offset-2 outline-none hover:underline focus-visible:ring-2"
        >
          <span aria-hidden>‹ </span>Applications
        </a>
        <OutboxView items={(out.data ?? []) as unknown as OutItem[]} replies={(replies.data ?? []) as ReplyItem[]} account={account.data ?? null} loadError={Boolean(out.error || replies.error)} />
        {counts && <LetterTest counts={counts} />}
      </div>
    </div>
  );
}

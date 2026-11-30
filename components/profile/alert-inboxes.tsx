"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import Button from "@/components/_ui/button";
import { addAlertInbox, dropAlertInbox } from "@/app/(crm)/profile/actions";

export type AlertInbox = { id: string; email: string; last_checked_at: string | null; last_found: number; last_error: string | null };

const when = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

// More Gmail inboxes, read only for job-alert emails. Applications still send from your main Gmail.
export default function AlertInboxes({ inboxes, main }: { inboxes: AlertInbox[]; main: string | null }) {
  const id = useId();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, start] = useTransition();

  function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string, field?: string) {
    if (busy) return;
    start(async () => {
      setProblem("");
      setNote("Working…");
      const r = await fn();
      if (!r.ok) {
        setNote("");
        setProblem(r.error);
        if (field) document.getElementById(field)?.focus();
        return;
      }
      setEmail("");
      setPassword("");
      setNote(done);
      router.refresh();
    });
  }

  return (
    <div id="alert-inboxes" className="border-line-strong flex scroll-mt-6 flex-col gap-3 border-t pt-3">
      <h3 className="text-[17px] font-semibold">More inboxes for job alerts</h3>
      <p className="leading-normal">
        Job alert emails from LinkedIn, Indeed, a11yjobs, Wellfound, Jobberman and other boards become jobs in your list.{" "}
        {main ? <>Your main Gmail ({main}) is already read.</> : "Your main Gmail is read once you connect it above."} Add other Gmail inboxes here. Nothing is ever sent from them.
      </p>
      {inboxes.length > 0 && (
        <ul aria-label="Connected alert inboxes" className="flex flex-col gap-2">
          {inboxes.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-4 py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <strong className="break-all">{b.email}</strong>
                <span className="text-soft text-[14px]">
                  {b.last_error
                    ? `Last read failed: ${b.last_error}`
                    : b.last_checked_at
                      ? `Last read ${when(b.last_checked_at)}: ${b.last_found} ${b.last_found === 1 ? "job" : "jobs"} from alerts`
                      : "Read with your next job search"}
                </span>
              </div>
              <Button variant="ghost" size="md" className="text-soft h-11 px-3" aria-disabled={busy} onClick={() => run(() => dropAlertInbox(b.id), `${b.email} removed.`)}>
                Remove<span className="sr-only"> {b.email}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addAlertInbox(email, password), "Inbox added. Its job alerts are read with your next job search.", `${id}-password`);
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-email`} className="text-[14px] font-medium">
            Gmail address (required)
          </label>
          <input id={`${id}-email`} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="border-line-strong bg-secondary focus-visible:ring-ring h-11 rounded-lg border px-3 outline-none focus-visible:ring-2 sm:max-w-[24em]" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-password`} className="text-[14px] font-medium">
            App password for that account (required)
          </label>
          <input
            id={`${id}-password`}
            type="password"
            autoComplete="off"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ""}`}
            className="border-line-strong bg-secondary focus-visible:ring-ring h-11 rounded-lg border px-3 outline-none focus-visible:ring-2 sm:max-w-[24em]"
          />
          <p id={`${id}-hint`} className="caption-style text-soft">
            Signed in as that account, make one at{" "}
            <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener" className="underline underline-offset-2">
              Google app passwords<span className="sr-only"> (opens in a new tab)</span>
            </a>
            . 16 letters; spaces are fine.
          </p>
        </div>
        <Button type="submit" variant="secondary" size="md" className="h-11 self-start px-5" aria-disabled={busy}>
          {busy ? "Checking with Gmail…" : "Add inbox"}
        </Button>
      </form>
      <p role="status" aria-live="polite" className="text-soft empty:hidden">
        {note}
      </p>
      {problem && (
        <p id={`${id}-problem`} role="alert" className="text-danger leading-normal">
          {problem}
        </p>
      )}
    </div>
  );
}

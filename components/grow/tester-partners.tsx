"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import Button from "@/components/_ui/button";
import { checkSite } from "@/app/(crm)/freelance/actions";

export type Partner = Record<string, string>;

const BOX =
  "rounded-2xl bg-white/[0.04] outline outline-1 -outline-offset-1 outline-white/[0.06]";
const EMAILS = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONES = /\+?\d[\d ()-]{7,}\d/g;
const checkable = (url = "") =>
  /^https?:\/\//.test(url) &&
  !/linkedin\.com|facebook\.com|x\.com|twitter\.com/.test(url);

export default function TesterPartners({
  partners,
  introHtml,
  added,
}: {
  partners: Partner[];
  introHtml: string | null;
  added: string[];
}) {
  const id = useId();
  const top = partners.filter((p) => p.top_5 === "yes");
  const rest = partners.filter((p) => p.top_5 !== "yes");
  if (!partners.length)
    return (
      <p className={`${BOX} text-soft p-5`}>
        No partner list yet. On your Mac, run{" "}
        <code className="text-foreground">
          node --env-file=.env.local scripts/clicky-sync.mjs
        </code>{" "}
        to load Clicky&rsquo;s work here.
      </p>
    );
  return (
    <div className="flex flex-col gap-10">
      <p className="text-soft max-w-[42em] leading-normal">
        Disability groups in Nigeria and Ghana that could refer paid testers.
        Add one to Audit outreach to check its site, then press{" "}
        <strong className="text-foreground font-medium">Ask to partner</strong>.
        It writes an email that offers a free fix and asks for paid testers.
        Nothing is sent: you read it and send it yourself.
      </p>
      {introHtml && (
        <details className={`${BOX} group`}>
          <summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl p-4 outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
            <span className="text-[16px] font-semibold">
              Clicky&rsquo;s intro drafts for the top 5
            </span>
            <span
              aria-hidden
              className="text-soft text-[13px] group-open:hidden"
            >
              Show
            </span>
            <span
              aria-hidden
              className="text-soft hidden text-[13px] group-open:inline"
            >
              Hide
            </span>
          </summary>
          <div
            className="border-t border-white/[0.06] p-4 text-[15px] leading-relaxed [&_a]:underline [&_blockquote]:mb-3 [&_blockquote]:border-l-2 [&_blockquote]:border-white/20 [&_blockquote]:pl-4 [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-[18px] [&_h3]:font-semibold [&_h4]:mt-5 [&_h4]:mb-2 [&_h4]:font-semibold [&_h5]:mt-4 [&_h5]:mb-1.5 [&_h5]:font-semibold [&_li]:mb-1 [&_p]:mb-3 [&_table]:mb-3 [&_td]:p-2 [&_th]:p-2 [&_th]:text-left [&_ul]:list-disc [&_ul]:pl-5"
            dangerouslySetInnerHTML={{ __html: introHtml }}
          />
        </details>
      )}
      <Group
        id={`${id}-top`}
        title="Top 5 picks"
        partners={top}
        added={added}
      />
      <Group
        id={`${id}-rest`}
        title="More groups"
        partners={rest}
        added={added}
      />
    </div>
  );
}

function Group({
  id,
  title,
  partners,
  added,
}: {
  id: string;
  title: string;
  partners: Partner[];
  added: string[];
}) {
  if (!partners.length) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-[22px] font-semibold tracking-[-0.015em]">
        {title}{" "}
        <span className="text-soft font-normal tabular-nums">
          {partners.length}
        </span>
      </h2>
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {partners.map((p) => (
          <Card
            key={p.organization}
            p={p}
            added={added.includes(host(p.website))}
          />
        ))}
      </ul>
    </section>
  );
}

const host = (u = "") =>
  u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "");

function Card({ p, added }: { p: Partner; added: boolean }) {
  const id = useId();
  const [msg, setMsg] = useState("");
  const [done, setDone] = useState(added);
  const [pending, start] = useTransition();
  const emails = [...new Set(p.public_contact_route?.match(EMAILS) ?? [])];
  const phones = [
    ...new Set(p.public_contact_route?.match(PHONES) ?? []),
  ].slice(0, 2);

  function add() {
    if (pending) return;
    start(async () => {
      setMsg(`Checking ${host(p.website)}…`);
      const r = await checkSite({
        company: p.organization,
        url: p.website,
        contactEmail: emails[0] ?? "",
        kind: "Tester partner",
        note: p.notes,
      });
      setMsg(
        r.ok ? `${r.note ?? "Added."} It is now in Audit outreach.` : r.error,
      );
      if (r.ok) setDone(true);
    });
  }

  return (
    <li
      aria-labelledby={`${id}-n`}
      className={`${BOX} flex min-w-0 flex-col gap-3 p-5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 id={`${id}-n`} className="text-[17px] font-semibold break-words">
            {p.organization}
          </h3>
          <p className="text-soft text-[14px]">
            {p.country} · {p.disability_focus}
          </p>
        </div>
        <p className="text-soft rounded-md bg-white/[0.06] px-2 py-1 text-[13px] font-semibold tabular-nums">
          {p.score_20} of 20
        </p>
      </div>
      <p className="text-[14px] leading-normal">{p.fit_rationale}</p>
      {(emails.length > 0 || phones.length > 0) && (
        <ul
          aria-label={`Ways to reach ${p.organization}`}
          className="flex flex-wrap gap-2 text-[14px]"
        >
          {emails.map((e) => (
            <li key={e}>
              <a
                href={`mailto:${e}`}
                className="border-line-strong focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xl border px-3 break-all outline-none hover:bg-white/[0.06] focus-visible:ring-2"
              >
                Email {e}
              </a>
            </li>
          ))}
          {phones.map((t) => (
            <li key={t}>
              <a
                href={`tel:${t.replace(/[^\d+]/g, "")}`}
                className="border-line-strong focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xl border px-3 outline-none hover:bg-white/[0.06] focus-visible:ring-2"
              >
                Call {t}
              </a>
            </li>
          ))}
        </ul>
      )}
      {!emails.length && !phones.length && p.public_contact_route && (
        <p className="text-soft text-[14px]">
          Contact: {p.public_contact_route}
        </p>
      )}
      {p.notes && (
        <p className="text-soft text-[14px] leading-normal">Note: {p.notes}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {done ? (
          <Link
            href="/freelance?view=audits"
            className="border-line-strong focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xl border px-4 text-[14px] font-medium outline-none hover:bg-white/[0.06] focus-visible:ring-2"
          >
            Open in Audit outreach
            <span className="sr-only">: {p.organization}</span>
          </Link>
        ) : checkable(p.website) ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            className="h-11 rounded-xl px-4"
            aria-disabled={pending}
            onClick={add}
          >
            {pending ? "Checking…" : "Add to Audit outreach"}
            <span className="sr-only"> {p.organization}</span>
          </Button>
        ) : (
          <p className="text-soft text-[14px]">
            No website to check. Reach them through the contact above.
          </p>
        )}
        {p.website && /^https?:\/\//.test(p.website) && (
          <a
            href={p.website}
            target="_blank"
            rel="noreferrer"
            className="text-soft focus-visible:ring-ring inline-flex min-h-11 items-center rounded-xl px-2 text-[14px] underline underline-offset-2 outline-none focus-visible:ring-2"
          >
            Visit {host(p.website)}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
      </div>
      <p
        role="status"
        aria-live="polite"
        className="text-soft text-[14px] empty:hidden"
      >
        {msg}
      </p>
    </li>
  );
}

import type { ClickyCategory, ClickyItem } from "@/lib/clicky/load";

const SECTIONS: { category: ClickyCategory; title: string; intro: string }[] = [
  {
    category: "offer",
    title: "Your offer",
    intro:
      "What to sell first, what it includes, and how it compares with 20 other audit services.",
  },
  {
    category: "report",
    title: "Report template",
    intro:
      "The five-page report you hand a client, and the research behind it.",
  },
  {
    category: "outreach",
    title: "Outreach drafts",
    intro:
      "First emails for the scanned companies, and what still needs checking by hand before you send.",
  },
  {
    category: "laws",
    title: "Laws your prospects must meet",
    intro:
      "Disability rules in Nigeria and Ghana, with one line to use in a conversation.",
  },
  {
    category: "linkedin",
    title: "LinkedIn",
    intro: "A plain-language profile and three posts to show the offer.",
  },
  {
    category: "study",
    title: "Study guides",
    intro: "Guides and checklists to use while you audit.",
  },
];

const PROSE =
  "text-[15px] leading-relaxed [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:border-white/20 [&_blockquote]:pl-4 [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-[18px] [&_h3]:font-semibold [&_h4]:mt-5 [&_h4]:mb-2 [&_h4]:text-[17px] [&_h4]:font-semibold [&_h5]:mt-4 [&_h5]:mb-1.5 [&_h5]:font-semibold [&_h6]:mt-3 [&_h6]:font-semibold [&_li]:mb-1 [&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mb-3 [&_table]:mb-3 [&_table]:w-full [&_table]:text-[14px] [&_td]:border-t [&_td]:border-white/10 [&_td]:p-2 [&_td]:align-top [&_th]:p-2 [&_th]:text-left [&_ul]:mb-3 [&_ul]:list-disc [&_ul]:pl-5";
const BOX =
  "rounded-2xl bg-white/[0.04] outline outline-1 -outline-offset-1 outline-white/[0.06]";
const OUT =
  "inline-flex min-h-11 items-center rounded-xl bg-secondary px-3.5 text-[14px] font-medium outline-none hover:bg-white/[0.12] focus-visible:ring-2 focus-visible:ring-ring";

const size = (n: number | null) =>
  n === null
    ? ""
    : n > 1_000_000
      ? `${(n / 1_000_000).toFixed(1)} MB`
      : `${Math.max(1, Math.round(n / 1000))} KB`;
const kindOf = (mime: string | null) =>
  mime?.includes("pdf")
    ? "PDF"
    : mime?.includes("word")
      ? "Word"
      : mime?.includes("sheet")
        ? "Excel"
        : mime?.includes("html")
          ? "web page"
          : mime?.startsWith("image/")
            ? "image"
            : "file";

export default function AuditKit({ items }: { items: ClickyItem[] }) {
  if (!items.length)
    return (
      <p className={`${BOX} text-soft p-5`}>
        Nothing from Clicky yet. On your Mac, run{" "}
        <code className="text-foreground">
          node --env-file=.env.local scripts/clicky-sync.mjs
        </code>{" "}
        to load its work here.
      </p>
    );
  return (
    <div className="flex flex-col gap-10">
      {SECTIONS.map((s) => {
        const mine = items.filter((i) => i.category === s.category);
        if (!mine.length) return null;
        const files = mine.filter((i) => i.kind === "file");
        const docs = mine.filter((i) => i.kind !== "file");
        return (
          <section
            key={s.category}
            aria-labelledby={`kit-${s.category}`}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <h2
                id={`kit-${s.category}`}
                className="text-[22px] font-semibold tracking-[-0.015em]"
              >
                {s.title}
              </h2>
              <p className="text-soft text-[14px]">{s.intro}</p>
            </div>
            {files.length > 0 && (
              <ul
                aria-label={`${s.title} downloads`}
                className="flex flex-wrap gap-2"
              >
                {files.map((f) => (
                  <li key={f.id}>
                    {f.url ? (
                      <a href={f.url} className={OUT}>
                        Download {f.title}
                        <span className="text-soft ml-1.5 font-normal">
                          {kindOf(f.mime)}, {size(f.size_bytes)}
                        </span>
                      </a>
                    ) : (
                      <span className="text-soft text-[14px]">
                        {f.title} could not be loaded.
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {docs.map((d) => (
              <details key={d.id} className={`${BOX} group`}>
                <summary className="focus-visible:ring-ring flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl p-4 outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[16px] font-semibold">{d.title}</span>
                    <span className="text-soft text-[13px]">
                      From Clicky: {d.job_title}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    className="text-soft shrink-0 text-[13px] group-open:hidden"
                  >
                    Show
                  </span>
                  <span
                    aria-hidden
                    className="text-soft hidden shrink-0 text-[13px] group-open:inline"
                  >
                    Hide
                  </span>
                </summary>
                <div className="border-t border-white/[0.06] p-4">
                  {d.html ? (
                    <div
                      className={PROSE}
                      dangerouslySetInnerHTML={{ __html: d.html }}
                    />
                  ) : d.rows ? (
                    <Table title={d.title} rows={d.rows} />
                  ) : null}
                </div>
              </details>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Table({
  title,
  rows,
}: {
  title: string;
  rows: Record<string, string>[];
}) {
  const cols = Object.keys(rows[0] ?? {});
  const label = (c: string) =>
    c.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase());
  return (
    <div
      role="region"
      aria-label={title}
      tabIndex={0}
      className="focus-visible:ring-ring max-w-full overflow-x-auto rounded-xl outline-none focus-visible:ring-2"
    >
      <table className="w-max min-w-full text-left text-[14px]">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr>
            {cols.map((c) => (
              <th
                key={c}
                scope="col"
                className="text-soft max-w-[22em] p-2 align-bottom font-medium"
              >
                {label(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/[0.06]">
              {cols.map((c) => (
                <td key={c} className="max-w-[22em] p-2 align-top break-words">
                  {/^https?:\/\/\S+$/.test(r[c]) ? (
                    <a
                      href={r[c]}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2"
                    >
                      {r[c].replace(/^https?:\/\/(www\.)?/, "").slice(0, 40)}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    r[c]
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

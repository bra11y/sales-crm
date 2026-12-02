import "server-only";
import { Marked } from "marked";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ClickyCategory =
  | "offer"
  | "report"
  | "laws"
  | "linkedin"
  | "study"
  | "prospects"
  | "partners"
  | "outreach";
export type ClickyItem = {
  id: string;
  job_title: string;
  source_file: string;
  category: ClickyCategory;
  title: string;
  kind: "markdown" | "table" | "file";
  html: string | null;
  rows: Record<string, string>[] | null;
  url: string | null;
  mime: string | null;
  size_bytes: number | null;
  made_at: string | null;
};

const md = new Marked({
  gfm: true,
  renderer: {
    html: () => "",
    heading({ tokens, depth }) {
      const level = Math.min(6, depth + 2);
      return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>`;
    },
    link({ href, tokens }) {
      const safe = /^(https?:|mailto:)/i.test(href)
        ? href.replace(/"/g, "%22")
        : "#";
      return `<a href="${safe}" target="_blank" rel="noreferrer">${this.parser.parseInline(tokens)}<span class="sr-only"> (opens in a new tab)</span></a>`;
    },
    image: () => "",
  },
});

export async function loadClicky(
  supabase: SupabaseClient,
  categories: ClickyCategory[],
): Promise<ClickyItem[]> {
  const { data, error } = await supabase
    .from("clicky_outputs")
    .select(
      "id, job_title, source_file, category, title, kind, body, rows, path, mime, size_bytes, made_at",
    )
    .in("category", categories)
    .order("made_at", { ascending: false });
  if (error || !data) return [];
  const paths = data.map((r) => r.path).filter(Boolean) as string[];
  const signed = paths.length
    ? ((
        await supabase.storage
          .from("clicky")
          .createSignedUrls(paths, 3600, { download: true })
      ).data ?? [])
    : [];
  const urlOf = new Map(signed.map((s) => [s.path, s.signedUrl]));
  return data.map((r) => ({
    id: r.id,
    job_title: r.job_title,
    source_file: r.source_file,
    category: r.category,
    title: r.title,
    kind: r.kind,
    html: r.kind === "markdown" && r.body ? (md.parse(r.body) as string) : null,
    rows: r.rows,
    url: r.path ? (urlOf.get(r.path) ?? null) : null,
    mime: r.mime,
    size_bytes: r.size_bytes,
    made_at: r.made_at,
  }));
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
export const firstEmail = (s = "") => s.match(EMAIL)?.[0] ?? "";

export type ClickyLead = {
  company: string;
  website: string;
  email: string;
  note: string;
};

export function leadsFrom(items: ClickyItem[]): ClickyLead[] {
  const out: ClickyLead[] = [];
  for (const it of items) {
    for (const r of it.rows ?? []) {
      const company = r.organization ?? "";
      const website = r.website || r.url || "";
      if (
        !company ||
        !/^https?:\/\//.test(website) ||
        out.some((l) => l.website === website)
      )
        continue;
      const contact =
        r.public_contact_or_accessibility_page ?? r.contact_route ?? "";
      const why = r.why_now
        ? r.why_now.split(/(?<=\.)\s/)[0]
        : (r.top_human_impact_issues ?? "");
      out.push({
        company,
        website,
        email: firstEmail(contact),
        note: why.slice(0, 300),
      });
    }
  }
  return out;
}

"use server";

import { revalidatePath } from "next/cache";
import { loadLogin } from "@/lib/apply/outbox";
import { auditHtml, type Finding } from "@/lib/audit/check";
import { fetchPage, siteUrl } from "@/lib/audit/fetch";
import { pitch, type PitchKind } from "@/lib/audit/pitch";
import { loadGigs } from "@/lib/gigs/load";
import { findLeads } from "@/lib/leads/find";
import { cleanPreferences } from "@/lib/jobs/preferences";
import { gigReply } from "@/lib/gigs/reply";
import { currentUserId, loadProfile } from "@/lib/jobs/profile";
import { saveDraft } from "@/lib/mail/gmail";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Result =
  | { ok: true; note?: string; text?: string }
  | { ok: false; error: string };
const PER_HOUR = 40;
const STATUSES = ["checked", "drafted", "sent", "replied", "won", "not_now"];

// Checks a company's site and saves what it found. Checking again updates the same row.
export async function checkSite(input: {
  company: string;
  url: string;
  contactName?: string;
  contactEmail?: string;
  kind?: string;
  note?: string;
}): Promise<Result> {
  const company = input.company.trim().slice(0, 200);
  const u = siteUrl(input.url);
  if (!company) return { ok: false, error: "Enter the company's name." };
  if (!u)
    return { ok: false, error: "Enter the company's website, like acme.com." };
  const email = (input.contactEmail ?? "").trim().slice(0, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, error: "That email address does not look right." };
  const supabase = await createSupabaseServerClient();
  const { count } = await supabase
    .from("audit_prospects")
    .select("id", { count: "exact", head: true })
    .gte("checked_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) >= PER_HOUR)
    return {
      ok: false,
      error: `You checked ${PER_HOUR} sites this hour. Try again later.`,
    };
  const page = await fetchPage(u);
  if (!page.ok) return { ok: false, error: page.error };
  const a = auditHtml(page.html);
  // Checking a site again updates its row; the address itself never changes.
  const fields = {
    company,
    contact_name: input.contactName?.trim().slice(0, 120) || null,
    contact_email: email || null,
    score: a.score,
    findings: a.findings,
    checked_at: new Date().toISOString(),
  };
  const { data: had } = await supabase
    .from("audit_prospects")
    .select("id")
    .eq("url", u.toString())
    .maybeSingle();
  const { error } = had
    ? await supabase.from("audit_prospects").update(fields).eq("id", had.id)
    : await supabase
        .from("audit_prospects")
        .insert({
          ...fields,
          url: u.toString(),
          kind: input.kind?.trim().slice(0, 80) || null,
          note: input.note?.trim().slice(0, 300) || null,
        });
  if (error)
    return {
      ok: false,
      error: "The check ran but could not be saved. Try again.",
    };
  revalidatePath("/freelance");
  return {
    ok: true,
    note: a.findings.length
      ? `${company}: ${a.findings.length} problem${a.findings.length === 1 ? "" : "s"} found, score ${a.score} of 100.`
      : `${company}: nothing a quick check can find. A real audit may still find problems.`,
  };
}

// Writes the cold email into your Gmail Drafts. Without Gmail, you get the text to copy.
export async function draftOutreach(
  id: string,
  kind: PitchKind = "client",
): Promise<Result> {
  if (!["client", "job", "support", "partner"].includes(kind))
    return {
      ok: false,
      error: "Pick freelance work, an offer of help, a job or a partnership.",
    };
  const supabase = await createSupabaseServerClient();
  const { data: p } = await supabase
    .from("audit_prospects")
    .select("company, url, contact_name, contact_email, findings")
    .eq("id", id)
    .maybeSingle();
  if (!p)
    return { ok: false, error: "That company was not found. Reload the page." };
  const findings = (p.findings ?? []) as Finding[];
  if (!findings.length && kind !== "support" && kind !== "partner")
    return {
      ok: false,
      error:
        "The quick check found nothing to mention, so there is no email to write. Offer to help and Ask to partner still work.",
    };
  const userId = await currentUserId();
  const admin = createSupabaseAdminClient();
  const profile = await loadProfile();
  if (!userId || !admin || !profile)
    return { ok: false, error: "Sign in again." };
  const person = profile.facts.person;
  const mail = pitch(
    p.company,
    p.url,
    findings,
    {
      name: person.name ?? "",
      brand: person.brand,
      portfolio: person.portfolio,
      cpacc: person.cpacc,
      promise: person.promise,
      a11y: /screen reader|wcag|accessib/i.test(
        JSON.stringify(profile.facts.skills),
      ),
      ...builds(JSON.stringify(profile.facts)),
    },
    p.contact_name ?? "",
    kind,
  );
  const login = await loadLogin(admin, userId, person.name);
  const text = `To: ${p.contact_email ?? ""}\nSubject: ${mail.subject}\n\n${mail.body}`;
  if (!login)
    return {
      ok: true,
      note: "Gmail is not connected, so here is the email to copy.",
      text,
    };
  try {
    await saveDraft(login, {
      to: p.contact_email ?? "",
      subject: mail.subject,
      text: mail.body,
    });
  } catch {
    return {
      ok: true,
      note: "Gmail did not take the draft. Here is the email to copy.",
      text,
    };
  }
  await supabase
    .from("audit_prospects")
    .update({ status: "drafted", drafted_at: new Date().toISOString() })
    .eq("id", id);
  revalidatePath("/freelance");
  return {
    ok: true,
    note: `Saved in your Gmail Drafts${p.contact_email ? ` to ${p.contact_email}` : ". Add their address there"}. Read it, then send it yourself.`,
    text,
  };
}

export async function setProspectStatus(
  id: string,
  status: string,
): Promise<Result> {
  if (!STATUSES.includes(status))
    return { ok: false, error: "Pick one of the listed stages." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("audit_prospects")
    .update({ status })
    .eq("id", id);
  if (error) return { ok: false, error: "That change was not saved." };
  revalidatePath("/freelance");
  return { ok: true };
}

export async function removeProspect(id: string): Promise<Result> {
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("audit_prospects")
    .delete()
    .eq("id", id);
  if (error) return { ok: false, error: "It could not be removed." };
  revalidatePath("/freelance");
  return { ok: true };
}

const GIG_STATUSES = ["drafted", "sent", "replied", "won", "not_for_me"];

// Writes a reply to a gig post into your Gmail Drafts. The post is looked up again here,
// so the address and wording come from the post itself, not from the page.
export async function draftGigReply(
  gigId: string,
): Promise<Result & { to?: string | null; url?: string }> {
  const { gigs } = await loadGigs();
  const gig = gigs.find((g) => g.id === gigId);
  if (!gig)
    return {
      ok: false,
      error:
        "That post is no longer in the feed. Open it from its link instead.",
    };
  const userId = await currentUserId();
  const admin = createSupabaseAdminClient();
  const profile = await loadProfile();
  if (!userId || !admin || !profile)
    return { ok: false, error: "Sign in again." };
  const mail = gigReply(gig, profile.facts);
  const mark = () => setGigStatus(gig, "drafted");
  const text = `${gig.email ? `To: ${gig.email}\n` : ""}Subject: ${mail.subject}\n\n${mail.body}`;
  // No email in the post: you reply where it was posted, so here is the text to paste.
  if (!gig.email) {
    await mark();
    return {
      ok: true,
      note: "The post has no email address. Copy this reply and answer on the post.",
      text,
      to: null,
      url: gig.url,
    };
  }
  const login = await loadLogin(admin, userId, profile.facts.person.name);
  if (!login)
    return {
      ok: true,
      note: "Gmail is not connected, so here is the reply to copy.",
      text,
      to: gig.email,
      url: gig.url,
    };
  try {
    await saveDraft(login, {
      to: gig.email,
      subject: mail.subject,
      text: mail.body,
    });
  } catch {
    return {
      ok: true,
      note: "Gmail did not take the draft. Here is the reply to copy.",
      text,
      to: gig.email,
      url: gig.url,
    };
  }
  await mark();
  revalidatePath("/freelance");
  return {
    ok: true,
    note: `Saved in your Gmail Drafts to ${gig.email}. Read it, then send it yourself.`,
    text,
    to: gig.email,
    url: gig.url,
  };
}

export async function setGigStatus(
  gig: { id: string; url: string; title: string },
  status: string,
): Promise<Result> {
  if (!GIG_STATUSES.includes(status))
    return { ok: false, error: "Pick one of the listed stages." };
  if (!/^https:\/\//.test(gig.url) || !gig.id)
    return { ok: false, error: "That post could not be saved." };
  const supabase = await createSupabaseServerClient();
  const { data: had } = await supabase
    .from("gig_replies")
    .select("id")
    .eq("gig_id", gig.id)
    .maybeSingle();
  const now = new Date().toISOString();
  const { error } = had
    ? await supabase
        .from("gig_replies")
        .update({ status, updated_at: now })
        .eq("id", had.id)
    : await supabase
        .from("gig_replies")
        .insert({
          gig_id: gig.id.slice(0, 120),
          url: gig.url.slice(0, 1000),
          title: gig.title.slice(0, 300),
          status,
          updated_at: now,
        });
  if (error) return { ok: false, error: "That change was not saved." };
  revalidatePath("/freelance");
  return { ok: true };
}

// The platforms you build in, read from your own Profile, so the email only claims what you do.
function builds(text: string) {
  const all: [RegExp, string][] = [
    [/wordpress/i, "WordPress"],
    [/shopify/i, "Shopify"],
    [/react|next\.?js|custom/i, "custom builds"],
  ];
  return {
    figma: /figma/i.test(text),
    builds: all.filter(([re]) => re.test(text)).map(([, name]) => name),
  };
}

// Turns the company finder on or off and sets its city and daily number.
export async function saveLeadFinder(input: {
  on: boolean;
  city: string;
  perDay: number;
}): Promise<Result> {
  const supabase = await createSupabaseServerClient();
  const userId = await currentUserId();
  const profile = await loadProfile();
  if (!userId || !profile) return { ok: false, error: "Sign in again." };
  const preferences = cleanPreferences({
    ...profile.preferences,
    leads: input,
  });
  const { error } = await supabase
    .from("job_profiles")
    .update({ preferences })
    .eq("user_id", userId);
  if (error) return { ok: false, error: "That was not saved. Try again." };
  revalidatePath("/freelance");
  return {
    ok: true,
    note: preferences.leads.on
      ? `Saved. ${preferences.leads.perDay} companies a day${preferences.leads.city ? `, including businesses in ${preferences.leads.city}` : ""}.`
      : "Saved. The finder is off.",
  };
}

// Runs the finder now instead of waiting for the morning: queues companies and checks a few.
export async function findLeadsNow(): Promise<Result> {
  const userId = await currentUserId();
  const admin = createSupabaseAdminClient();
  if (!userId || !admin) return { ok: false, error: "Sign in again." };
  const r = await findLeads(admin, userId, new Date(), Date.now() + 110_000);
  if (!r.ok) return r;
  revalidatePath("/freelance");
  if (!r.queued && !r.checked)
    return {
      ok: true,
      note: r.error
        ? `Nothing new yet. ${r.error} It tries again tomorrow.`
        : "Turn the finder on first, then try again.",
    };
  return {
    ok: true,
    note: `Found ${r.queued} new ${r.queued === 1 ? "company" : "companies"} and checked ${r.checked}.${r.error ? ` ${r.error} Businesses in your city are tried again tomorrow.` : ""} The rest are checked each morning.`,
  };
}

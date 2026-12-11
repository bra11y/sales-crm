import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildApplicationEvent } from "@/lib/crm/application-event";
import { applyEvent } from "@/lib/crm/apply";
import { supabaseCrmDb } from "@/lib/crm/supabase-db";
import type { Facts, Proof } from "@/lib/jobs/facts";
import type { JobPost } from "@/lib/jobs/sources";
import { loadProfile } from "@/lib/jobs/profile";
import { open, readKey, seal } from "@/lib/mail/crypto";
import { type Contact, findContactEmail, findRequiredSubject, isEmail } from "@/lib/mail/extract";
import { findHiringEmail, hiringNote, type HiringLookup } from "@/lib/mail/hiring";
import type { CompanyInfo } from "@/lib/jobs/company";
import { alertBoard, parseAlert } from "@/lib/mail/alerts";
import { type MailLogin, readInbox, sendMail, testLogin } from "@/lib/mail/gmail";
import { isAutoReply, matchReply, snippet, suggestStage } from "@/lib/mail/reply";
import { autoApply } from "./auto";
import { buildDigest, gatherDigest } from "@/lib/alerts/digest";
import { followUpTimes, guessZone, inWindow, nextWindow, sendBudget, zoneTime } from "@/lib/mail/schedule";
import { cvPdf } from "@/lib/pdf/cv";
import { classifyMail, companyDomains, EVENT_TITLE, isJobSender, matchJob, nextStatus, receiptJob, type Status, type TrackedJob } from "./track";
import { aiProviders, type Why, writeWhy } from "./ai";
import { type Humanized, humanizeLetter } from "./humanize";
import { attachmentName, cleanRole, countShapes, draftApplication, nextShape, findReadCheck, followUps, generalCvName, type ReadCheck, unnamed, withEmail } from "./compose";
export { generalCvName };

type Db = SupabaseClient;
type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

type JobRow = {
  id: string;
  user_id: string;
  title: string;
  company: string;
  description: string;
  location: string;
  apply_url: string;
  track: string;
  matched: string[];
  gaps: string[];
  status: string;
  contact_email: string | null;
  contact_source: string | null;
  draft: (Why & { at: string; shape?: string; letter?: Humanized & { from: string } }) | null;
  company_info: CompanyInfo | null;
};
type OutRow = {
  id: string;
  user_id: string;
  job_id: string | null;
  parent_id: string | null;
  kind: string;
  to_email: string;
  subject: string;
  body: string;
  cv_markdown: string | null;
  attachment_name: string | null;
  send_after: string;
};

const JOB_COLS = "id, user_id, title, company, description, location, apply_url, track, matched, gaps, status, contact_email, contact_source, draft, company_info";

export type Prepared = {
  jobId: string;
  contact: Contact | null;
  // The exact subject line the post asks for. Null when it leaves the subject to you.
  requiredSubject: string | null;
  // Where the address came from: quoted from the post, found on their website, or typed by you.
  contactFrom: "post" | "website" | "you" | null;
  // Their website was searched and had no hiring email. Null when it was not searched.
  searchedSite: string | null;
  // No address yet and their website has not been searched: the panel searches it next.
  siteUnsearched: boolean;
  subject: string;
  body: string;
  cover: string;
  attachment: string;
  why: Why;
  // How the email body was written: rewritten in your voice, or the plain rule-built letter.
  letter: Humanized;
  problems: string[];
  notes: string[];
  gaps: string[];
  applyUrl: string;
  proof: Proof[];
  person: Record<"name" | "email" | "phone" | "linkedin" | "portfolio" | "location", string>;
  sendsLater: string | null;
  mail: { email: string | null; tested: boolean };
  outbox: { status: string; sentAt: string | null } | null;
  minMonthlyUsd: number;
  // The post asks you to prove you read it (a word, a tag). Null when it does not.
  readCheck: ReadCheck | null;
};

// ---------- Gmail login ----------

export async function connectGmail(db: Db, userId: string, email: string, password: string): Promise<Result<object>> {
  const key = readKey();
  if (!key) return { ok: false, error: "The server has no MAIL_ENCRYPTION_KEY yet, so it can't store the password safely." };
  const address = email.trim().toLowerCase();
  const secret = password.replace(/\s+/g, "");
  if (!isEmail(address)) return { ok: false, error: "Enter your full Gmail address, like name@gmail.com." };
  if (!/^[a-z]{16}$/i.test(secret)) return { ok: false, error: "An app password is 16 letters. Copy it again from your Google account." };
  const problem = await testLogin({ email: address, password: secret });
  if (problem) return { ok: false, error: problem };
  const s = seal(secret, key);
  const { error } = await db
    .from("mail_accounts")
    .upsert({ user_id: userId, email: address, secret_ciphertext: s.ciphertext, secret_iv: s.iv, secret_tag: s.tag, connected_at: new Date().toISOString(), last_uid: null, test_sent_at: null });
  return error ? { ok: false, error: "The connection worked, but it could not be saved. Try again." } : { ok: true };
}

export async function loadLogin(db: Db, userId: string, name?: string): Promise<(MailLogin & { lastUid: number | null; tested: boolean }) | null> {
  const key = readKey();
  const { data } = await db.from("mail_accounts").select("email, secret_ciphertext, secret_iv, secret_tag, last_uid, test_sent_at").eq("user_id", userId).maybeSingle();
  if (!data || !key) return null;
  const password = open({ ciphertext: data.secret_ciphertext, iv: data.secret_iv, tag: data.secret_tag }, key);
  return { email: data.email, password, name, lastUid: data.last_uid, tested: Boolean(data.test_sent_at) };
}

export async function sendTestEmail(db: Db, userId: string): Promise<Result<{ to: string }>> {
  const profile = await loadProfile(db, userId);
  const login = await loadLogin(db, userId, profile?.facts.person.name);
  if (!login || !profile) return { ok: false, error: "Connect Gmail first." };
  const draft = draftApplication(
    { title: "Test Role", company: "Your own inbox", description: "A test of the Sales CRM apply email." },
    withEmail(profile.facts, login.email),
    "This is a test of the email employers will get.",
  );
  try {
    await sendMail(login, {
      to: login.email,
      subject: `[Test] ${draft.subject}`,
      text: `This is a test from your Sales CRM. Employers get emails that look like this, with your CV attached.\n\n---\n\n${draft.body}`,
      attachments: [{ filename: attachmentName(profile.facts, "test"), content: Buffer.from(await cvPdf(draft.cv, `${profile.facts.person.name} CV`)) }],
    });
  } catch {
    return { ok: false, error: "Gmail refused the test email. Reconnect Gmail with a new app password." };
  }
  await db.from("mail_accounts").update({ test_sent_at: new Date().toISOString() }).eq("user_id", userId);
  return { ok: true, to: login.email };
}

// ---------- preparing ----------

async function loadJob(db: Db, userId: string, jobId: string) {
  const { data } = await db.from("job_posts").select(JOB_COLS).eq("id", jobId).eq("user_id", userId).maybeSingle();
  return data as JobRow | null;
}

// "cached" uses only a recent website search, so the letter shows at once and the panel
// searches the site next with its own progress note. Overnight runs wait for the search.
export async function prepare(db: Db, userId: string, jobId: string, opts: { oidc?: string | null; fresh?: boolean; site?: "wait" | "cached" } = {}): Promise<Result<{ p: Prepared }>> {
  const job = await loadJob(db, userId, jobId);
  if (!job) return { ok: false, error: "That job was not found." };
  const profile = await loadProfile(db, userId);
  if (!profile) return { ok: false, error: "Your Profile could not be loaded." };
  const { data: account } = await db.from("mail_accounts").select("email, test_sent_at").eq("user_id", userId).maybeSingle();
  const facts = withEmail(profile.facts, account?.email);

  let contact: Contact | null = job.contact_email ? { email: job.contact_email, sentence: job.contact_source ?? "" } : findContactEmail(job.description);
  // No address in the post: look for one on their website while the letter is written.
  const [why, site] = await Promise.all([
    job.draft?.why && !opts.fresh
      ? Promise.resolve(job.draft as Why)
      : writeWhy({ title: job.title, company: job.company, description: job.description }, facts, job.matched, profile.preferences.ai === "off" ? [] : aiProviders(process.env, opts.oidc)),
    contact ? Promise.resolve(null) : opts.site === "cached" ? Promise.resolve(freshHiring(job)) : hiringLookup(db, job),
  ]);
  if (!contact && site?.found) contact = { email: site.found.email, sentence: hiringNote(site.found) };
  // The letter format is picked once per job, so the letter you read is the one that is sent.
  const shape = job.draft?.shape ?? (await pickShape(db, userId, job, facts));
  if (!job.draft?.why || opts.fresh || !job.draft?.shape) await db.from("job_posts").update({ draft: { ...why, shape, at: new Date().toISOString() } }).eq("id", job.id);
  if (contact && contact.email !== job.contact_email) await db.from("job_posts").update({ contact_email: contact.email, contact_source: contact.sentence }).eq("id", job.id);
  const d = draftApplication({ title: job.title, company: job.company, description: job.description, track: job.track }, facts, why.why, why.manager, { shape });
  const from = createHash("sha256").update(`${d.body}|${profile.preferences.voice}`).digest("hex").slice(0, 16);
  const cached = job.draft?.letter?.from === from && !opts.fresh ? job.draft.letter : null;
  const letter: Humanized =
    cached ?? (d.problems.length ? { body: d.body, source: "rules", note: "The letter has a gap to fill first." } : await humanizeLetter(d.body, profile.preferences.voice, profile.preferences.ai === "off" ? [] : aiProviders(process.env, opts.oidc)));
  if (!cached && letter.source === "ai") await db.from("job_posts").update({ draft: { ...why, shape, at: new Date().toISOString(), letter: { ...letter, from } } }).eq("id", job.id);
  const zone = guessZone(job.location);
  const now = new Date();
  const { data: out } = await db.from("applications_outbox").select("status, sent_at").eq("job_id", job.id).eq("kind", "application").in("status", ["queued", "sent"]).maybeSingle();
  return {
    ok: true,
    p: {
      jobId: job.id,
      contact,
      contactFrom: contactFrom(contact),
      requiredSubject: findRequiredSubject(job.description, job.title),
      searchedSite: !contact && site?.domain ? site.domain : null,
      siteUnsearched: !contact && !site && Boolean(job.company.trim() || job.apply_url),
      subject: findRequiredSubject(job.description, job.title) ?? d.subject,
      body: unnamed(letter.body, facts),
      cover: d.cover,
      attachment: attachmentName(facts, job.company),
      why,
      letter,
      problems: d.problems,
      notes: d.notes,
      gaps: d.gaps,
      applyUrl: job.apply_url,
      proof: d.proof,
      person: {
        name: facts.person.name ?? "",
        email: facts.person.email ?? "",
        phone: facts.person.phone ?? "",
        linkedin: facts.person.linkedin ?? "",
        portfolio: facts.person.portfolio ?? "",
        location: facts.person.location ?? "",
      },
      sendsLater: inWindow(now, zone) ? null : zoneTime(nextWindow(now, zone), zone),
      mail: { email: account?.email ?? null, tested: Boolean(account?.test_sent_at) },
      outbox: out ? { status: out.status, sentAt: out.sent_at } : null,
      minMonthlyUsd: profile.preferences.minMonthlyUsd,
      readCheck: findReadCheck(job.description),
    },
  };
}

export function contactFrom(c: Contact | null): Prepared["contactFrom"] {
  if (!c) return null;
  if (c.sentence.startsWith("Found on their website")) return "website";
  if (c.sentence.startsWith("You typed")) return "you";
  return "post";
}

const HIRING_FRESH_DAYS = 14;

// Searches the company's website for a hiring email, at most once every 14 days per job,
// and keeps the answer on the job. Gives up after 25 seconds so Apply never hangs.
function freshHiring(job: Pick<JobRow, "company_info">): HiringLookup | null {
  const old = job.company_info?.hiring;
  return old && Date.now() - Date.parse(old.checkedAt) < HIRING_FRESH_DAYS * 86_400_000 ? old : null;
}

export async function hiringLookup(db: Db, job: Pick<JobRow, "id" | "company" | "apply_url" | "company_info">, force = false): Promise<HiringLookup | null> {
  const old = force ? null : freshHiring(job);
  if (old) return old;
  if (!job.company.trim() && !job.apply_url) return null;
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 15_000));
  const found = await Promise.race([findHiringEmail(job.company, job.apply_url, null).catch(() => null), timeout]);
  if (!found) return null;
  const info = job.company_info ?? { name: job.company, domain: found.domain, website: found.domain ? `https://${found.domain}` : null, summary: "", logo: null, links: [], checkedAt: found.checkedAt };
  await db.from("job_posts").update({ company_info: { ...info, hiring: found } }).eq("id", job.id);
  return found;
}

export type HiringResult = { email: string | null; note: string; domain: string | null };

// "Search their website": a fresh search for one job, saved on the job when it finds one.
export async function searchHiring(db: Db, userId: string, jobId: string, force = true): Promise<Result<HiringResult>> {
  const job = await loadJob(db, userId, jobId);
  if (!job) return { ok: false, error: "That job was not found." };
  if (job.contact_email) return { ok: true, email: job.contact_email, note: job.contact_source ?? "", domain: job.company_info?.domain ?? null };
  const site = await hiringLookup(db, job, force);
  if (!site) return { ok: false, error: "Their website took too long to answer. Try again in a minute." };
  if (!site.domain) return { ok: true, email: null, domain: null, note: `No website was found for ${job.company || "this company"}. If you know a recruiter's address, type it in the To box.` };
  if (!site.found)
    return { ok: true, email: null, domain: site.domain, note: `No hiring email on ${site.domain} (${site.checked.length} pages read). Apply on their form, or type a recruiter's address if you have one.` };
  const note = hiringNote(site.found);
  await db.from("job_posts").update({ contact_email: site.found.email, contact_source: note }).eq("id", job.id);
  return { ok: true, email: site.found.email, note, domain: site.domain };
}

export async function cvFor(db: Db, userId: string, jobId: string): Promise<{ name: string; pdf: Uint8Array } | null> {
  const job = await loadJob(db, userId, jobId);
  const profile = await loadProfile(db, userId);
  if (!job || !profile) return null;
  const { data: account } = await db.from("mail_accounts").select("email").eq("user_id", userId).maybeSingle();
  const facts = withEmail(profile.facts, account?.email);
  const d = draftApplication({ title: job.title, company: job.company, description: job.description, track: job.track }, facts, job.draft?.why ?? "", job.draft?.manager ?? "", { shape: job.draft?.shape });
  return { name: attachmentName(facts, job.company), pdf: await cvPdf(d.cv, `${facts.person.name} CV`) };
}

// For a page that is not a job in your CRM: the newest CV you uploaded to Documents as a PDF,
// or, if there is none, a plain CV made from your Profile. Never one tailored to another job.
export async function generalCv(db: Db, userId: string): Promise<{ name: string; pdf: Uint8Array; from: "documents" | "profile" } | null> {
  const profile = await loadProfile(db, userId);
  if (!profile) return null;
  const upload = await defaultCvDoc(db, userId);
  if (upload) {
    const { data: file } = await db.storage.from("documents").download(upload.path);
    if (file) return { name: generalCvName(profile.facts, upload.path), pdf: new Uint8Array(await file.arrayBuffer()), from: "documents" };
  }
  const { data: account } = await db.from("mail_accounts").select("email").eq("user_id", userId).maybeSingle();
  const facts = withEmail(profile.facts, account?.email);
  const d = draftApplication({ title: "", company: "", description: "" }, facts, "");
  return { name: generalCvName(facts), pdf: await cvPdf(d.cv, `${facts.person.name} CV`), from: "profile" };
}

export async function defaultCvDoc(db: Db, userId: string): Promise<{ title: string; path: string } | null> {
  const { data } = await db.from("documents").select("title, path").eq("user_id", userId).eq("kind", "cv").eq("mime", "application/pdf").order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data ?? null;
}

// ---------- CRM record ----------

// How an application went out, kept as proof on the job's history.
export type AppliedProof = { via: "email" | "form" | "manual"; kind: "sent_email" | "submitted_form" | "marked_applied"; title: string; detail: string; evidence?: Record<string, string> };

export const MANUAL_PROOF: AppliedProof = {
  via: "manual",
  kind: "marked_applied",
  title: "You marked it as applied",
  detail: "No proof from the company yet. Their confirmation email shows here when it arrives.",
};

// Adds the proof and moves the job to Applied, unless it is already further along.
export async function noteApplied(db: Db, userId: string, jobId: string, proof: AppliedProof) {
  const { data: job } = await db.from("job_posts").select("status, applied_at, applied_via").eq("id", jobId).eq("user_id", userId).maybeSingle();
  if (!job) return;
  const now = new Date().toISOString();
  await db.from("application_events").insert({ user_id: userId, job_id: jobId, kind: proof.kind, title: proof.title, detail: proof.detail, evidence: proof.evidence ?? {}, at: now });
  const patch: Record<string, string> = {};
  if (!job.applied_at) Object.assign(patch, { applied_at: now, applied_via: proof.via });
  else if (proof.via !== "manual" && job.applied_via === "manual") patch.applied_via = proof.via;
  if (["new", "saved", "dismissed"].includes(job.status)) Object.assign(patch, { status: "applied", status_changed_at: now });
  if (Object.keys(patch).length) await db.from("job_posts").update(patch).eq("id", jobId);
}

async function recordInCrm(db: Db, userId: string, job: JobRow, facts: Facts, docs: { cv: string; cover: string }, manager: string, proof: AppliedProof) {
  const { data: owner } = await db.from("workspace_members").select("role").eq("workspace_id", 1).eq("user_id", userId).eq("role", "owner").maybeSingle();
  if (owner) {
    const built = buildApplicationEvent({
      company: job.company,
      role: cleanRole(job.title),
      manager,
      track: facts.tracks[job.track]?.label ?? "Accessibility",
      contract: false,
      documents: docs,
      jd: job.description,
      matched: job.matched,
      gaps: job.gaps,
    });
    if (built.ok) await applyEvent(built.event, supabaseCrmDb(db));
  }
  await noteApplied(db, userId, job.id, proof);
}

export async function markApplied(db: Db, userId: string, jobId: string, proof: AppliedProof = MANUAL_PROOF): Promise<Result<object>> {
  const job = await loadJob(db, userId, jobId);
  const profile = await loadProfile(db, userId);
  if (!job || !profile) return { ok: false, error: "That job was not found." };
  const d = draftApplication({ title: job.title, company: job.company, description: job.description, track: job.track }, profile.facts, job.draft?.why ?? "", job.draft?.manager ?? "", { shape: job.draft?.shape });
  await recordInCrm(db, userId, job, profile.facts, { cv: d.cv, cover: d.cover }, job.draft?.manager ?? "", proof);
  return { ok: true };
}

// ---------- sending ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sentLastDay(db: Db, userId: string, now: Date): Promise<Date[]> {
  const { data } = await db
    .from("applications_outbox")
    .select("sent_at")
    .eq("user_id", userId)
    .eq("status", "sent")
    .neq("kind", "test")
    .gte("sent_at", new Date(now.getTime() - 86_400_000).toISOString());
  return (data ?? []).map((r) => new Date(r.sent_at as string));
}

async function deliver(db: Db, login: MailLogin, row: OutRow): Promise<string | null> {
  let inReplyTo: string | undefined;
  if (row.parent_id) {
    const { data: parent } = await db.from("applications_outbox").select("message_id").eq("id", row.parent_id).maybeSingle();
    inReplyTo = parent?.message_id ?? undefined;
  }
  try {
    const attachments =
      row.cv_markdown && row.attachment_name ? [{ filename: row.attachment_name, content: Buffer.from(await cvPdf(row.cv_markdown, row.attachment_name.replace(/\.pdf$/, ""))) }] : undefined;
    const messageId = await sendMail(login, { to: row.to_email, subject: row.subject, text: row.body, attachments, inReplyTo, references: inReplyTo });
    await db.from("applications_outbox").update({ status: "sent", sent_at: new Date().toISOString(), message_id: messageId, error: null }).eq("id", row.id);
    return null;
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 300) : "Unknown error";
    await db.from("applications_outbox").update({ status: "failed", error }).eq("id", row.id);
    return error;
  }
}

async function afterSent(db: Db, userId: string, row: OutRow) {
  if (!row.job_id) return;
  const { data: sentRow } = await db.from("applications_outbox").select("message_id, sent_at").eq("id", row.id).maybeSingle();
  if (row.kind === "follow_up_1" || row.kind === "follow_up_2") {
    await db
      .from("application_events")
      .insert({
        user_id: userId,
        job_id: row.job_id,
        kind: "follow_up",
        title: `Follow-up ${row.kind.slice(-1)} sent to ${row.to_email}`,
        detail: "Sent from your Gmail, in the same email thread.",
        evidence: { to: row.to_email, messageId: sentRow?.message_id ?? "" },
      });
    return;
  }
  if (row.kind !== "application") return;
  const job = await loadJob(db, userId, row.job_id);
  const profile = await loadProfile(db, userId);
  if (!job || !profile) return;
  const manager = job.draft?.manager ?? "";
  const d = draftApplication({ title: job.title, company: job.company, description: job.description, track: job.track }, profile.facts, job.draft?.why ?? "", manager, { shape: job.draft?.shape });
  await recordInCrm(db, userId, job, profile.facts, { cv: row.cv_markdown ?? d.cv, cover: d.cover }, manager, {
    via: "email",
    kind: "sent_email",
    title: `Emailed to ${row.to_email}`,
    detail: `Sent from your Gmail with your CV attached (${row.attachment_name ?? "CV.pdf"}). It is in your Gmail Sent folder under "${row.subject}".`,
    evidence: { to: row.to_email, subject: row.subject, messageId: sentRow?.message_id ?? "" },
  });
  const sentAt = new Date();
  const [t1, t2] = followUpTimes(sentAt, guessZone(job.location));
  const [b1, b2] = followUps(profile.facts, { role: cleanRole(job.title), company: job.company, manager, matched: job.matched, sentAt, proof: d.proof });
  const subject = row.subject.startsWith("Re: ") ? row.subject : `Re: ${row.subject}`;
  await db.from("applications_outbox").insert([
    { user_id: userId, job_id: job.id, parent_id: row.id, kind: "follow_up_1", to_email: row.to_email, subject, body: b1, send_after: t1.toISOString() },
    { user_id: userId, job_id: job.id, parent_id: row.id, kind: "follow_up_2", to_email: row.to_email, subject, body: b2, send_after: t2.toISOString() },
  ]);
}

// Sends what is due, keeping to the daily limit and the gap. Stops at `deadline`.
export async function sendDue(db: Db, userId: string, now: Date, deadline: number, onlyId?: string): Promise<{ sent: number; errors: string[]; waiting: string | null }> {
  const profile = await loadProfile(db, userId);
  const login = await loadLogin(db, userId, profile?.facts.person.name);
  if (!login) return { sent: 0, errors: [], waiting: null };
  let q = db
    .from("applications_outbox")
    .select("id, user_id, job_id, parent_id, kind, to_email, subject, body, cv_markdown, attachment_name, send_after")
    .eq("user_id", userId)
    .eq("status", "queued")
    .lte("send_after", now.toISOString())
    .order("send_after")
    .limit(15);
  if (onlyId) q = q.eq("id", onlyId);
  const { data: rows } = await q;
  const recent = await sentLastDay(db, userId, now);
  const errors: string[] = [];
  let sent = 0;
  for (const row of (rows ?? []) as OutRow[]) {
    let budget = sendBudget(recent, new Date());
    if (!budget.ok && budget.reason === "too_soon" && Date.now() + budget.waitSeconds * 1000 < deadline) {
      await sleep(budget.waitSeconds * 1000);
      budget = sendBudget(recent, new Date());
    }
    if (!budget.ok)
      return { sent, errors, waiting: budget.reason === "daily_limit" ? "You reached today's limit. The rest send tomorrow." : "Waiting a few seconds between emails. The rest send on the next run." };
    const error = await deliver(db, login, row);
    if (error) errors.push(error);
    else {
      sent++;
      recent.push(new Date());
      await afterSent(db, userId, row);
    }
  }
  return { sent, errors, waiting: null };
}

export async function applyByEmail(
  db: Db,
  userId: string,
  jobId: string,
  input: { to: string; subject: string; body: string; anyway: boolean; oidc?: string | null; holdUntil?: Date },
): Promise<Result<{ status: "sent" | "queued"; note: string }>> {
  const login = await loadLogin(db, userId);
  if (!login) return { ok: false, error: "Connect your Gmail in Profile first. The app sends from your own address." };
  if (!login.tested) return { ok: false, error: "Send yourself the test email in Profile first. It checks Gmail works before anything goes to an employer." };
  const to = input.to.trim().toLowerCase();
  if (!isEmail(to)) return { ok: false, error: "Enter the employer's email address in the Send to box." };
  if (to === login.email.toLowerCase()) return { ok: false, error: "That is your own address. Enter the employer's address." };
  const r = await prepare(db, userId, jobId, { oidc: input.oidc });
  if (!r.ok) return r;
  const p = r.p;
  if (p.outbox) return { ok: false, error: p.outbox.status === "sent" ? "You already sent this application." : "This application is already waiting to send. See the Outbox." };
  if (p.problems.length) return { ok: false, error: `Fix this first: ${p.problems[0]}` };
  const subject = input.subject.trim().slice(0, 200) || p.subject;
  if (p.requiredSubject && !subject.includes(p.requiredSubject))
    return { ok: false, error: `The post asks for this exact subject: "${p.requiredSubject}". Put it back in the Subject box, so their inbox filter keeps your email.` };
  const body = input.body.trim().slice(0, 20_000) || p.body;
  if (/\[[^\]\n]+\](?!\()/.test(body)) return { ok: false, error: "The email still has a [bracket] gap. Fill it in, then send." };
  // The employer asked for proof the post was read. It goes in only after you confirm you read it.
  if (p.readCheck && !(p.readCheck.word ? `${subject}\n${body}`.includes(p.readCheck.word) : body.includes("I read the whole post")))
    return { ok: false, error: `This post asks you to mention "${p.readCheck.word || p.readCheck.tag}" to show you read it. Read the post, then tick "I read the whole post".` };

  const job = (await loadJob(db, userId, jobId))!;
  const profile = (await loadProfile(db, userId))!;
  const facts = withEmail(profile.facts, login.email);
  const d = draftApplication({ title: job.title, company: job.company, description: job.description, track: job.track }, facts, p.why.why, p.why.manager, { shape: job.draft?.shape });
  const now = new Date();
  const zone = guessZone(job.location);
  // Auto-apply holds each email first, so you can cancel it in the Outbox.
  const sendAfter = input.holdUntil ? nextWindow(input.holdUntil, zone) : input.anyway ? now : nextWindow(now, zone);
  const { data: row, error } = await db
    .from("applications_outbox")
    .insert({
      user_id: userId,
      job_id: jobId,
      kind: "application",
      to_email: to,
      subject,
      body: body + "\n",
      cv_markdown: d.cv,
      attachment_name: p.attachment,
      send_after: sendAfter.toISOString(),
      ai_note: p.letter.source === "ai" ? `Letter in your voice: ${p.letter.provider}` : (p.why.provider ?? p.why.note ?? null),
      auto: Boolean(input.holdUntil),
    })
    .select("id")
    .single();
  if (error || !row) return { ok: false, error: "The application could not be queued. Try again." };
  if (to !== p.contact?.email) await db.from("job_posts").update({ contact_email: to, contact_source: "You typed this address." }).eq("id", jobId);

  if (sendAfter > now) return { ok: true, status: "queued", note: `Queued. It sends at ${zoneTime(sendAfter, zone)}, inside the employer's work hours.` };
  const res = await sendDue(db, userId, now, Date.now() + 20_000, row.id);
  if (res.sent) return { ok: true, status: "sent", note: `Sent to ${to}. Follow-ups are set for 5 and 10 days from now, and stop if they reply.` };
  if (res.errors.length) return { ok: false, error: `Gmail did not send it: ${res.errors[0]}. It is marked failed in the Outbox.` };
  return { ok: true, status: "queued", note: res.waiting ?? "Queued. It sends on the next run." };
}

// ---------- replies ----------

export async function checkReplies(db: Db, userId: string): Promise<{ found: number; error?: string }> {
  const login = await loadLogin(db, userId);
  if (!login) return { found: 0 };
  const since = new Date(Date.now() - 120 * 86_400_000).toISOString();
  const { data } = await db
    .from("applications_outbox")
    .select("id, job_id, parent_id, kind, message_id, to_email")
    .eq("user_id", userId)
    .eq("status", "sent")
    .neq("kind", "test")
    .not("message_id", "is", null)
    .gte("sent_at", since);
  const rows = data ?? [];
  // Jobs you applied to on a form: their emails come from the company or its hiring system.
  const { data: open } = await db
    .from("job_posts")
    .select("id, title, company, apply_url, url, status, company_info")
    .eq("user_id", userId)
    .in("status", ["applied", "replied", "interview", "no_reply"])
    .gte("applied_at", since)
    .order("applied_at", { ascending: false });
  const applied = (open ?? []) as { id: string; title: string; company: string; apply_url: string; url: string; status: Status; company_info: { links?: { href: string }[] } | null }[];
  const tracked: TrackedJob[] = applied.map((j) => ({ id: j.id, title: j.title, company: j.company, domains: companyDomains([j.apply_url, j.url, ...(j.company_info?.links ?? []).map((l) => l.href)]) }));
  const sent = rows.map((r) => ({ id: r.id as string, messageId: r.message_id as string, toEmail: r.to_email as string }));
  const domains = new Set(sent.map((s) => s.toEmail.split("@")[1]));
  const addresses = new Set(sent.map((s) => s.toEmail));
  let inbox;
  try {
    inbox = await readInbox(login, login.lastUid, (from) => addresses.has(from) || domains.has(from.split("@")[1]) || isJobSender(from, tracked));
  } catch {
    return { found: 0, error: "Gmail would not let the app read the inbox. Check that IMAP is on." };
  }
  let found = 0;
  for (const m of inbox.messages) {
    const kind = classifyMail(m.subject, m.text);
    // Receipts are sent by machines, so only out-of-office notes are skipped for them.
    if (kind !== "confirmed" && isAutoReply(m)) continue;
    const s = matchReply(m, sent);
    let jobId: string | null = null;
    if (s) {
      const row = rows.find((r) => r.id === s.id)!;
      const root = row.kind === "application" ? row.id : row.parent_id;
      jobId = row.job_id;
      if (kind !== "confirmed") {
        const { error } = await db.from("application_replies").insert({
          user_id: userId,
          job_id: row.job_id,
          outbox_id: root,
          message_id: m.messageId,
          from_email: m.from,
          subject: m.subject.slice(0, 300),
          received_at: m.receivedAt ?? new Date().toISOString(),
          snippet: snippet(m.text),
          suggested_stage: suggestStage(m.subject, m.text),
        });
        if (!error) await db.from("applications_outbox").update({ status: "cancelled", error: "They replied, so this follow-up was cancelled." }).eq("parent_id", root).eq("status", "queued");
      }
    } else jobId = matchJob(m, tracked)?.id ?? null;
    // A receipt for a job you applied to outside the CRM puts that job on the board.
    if (!jobId && kind === "confirmed" && isJobSender(m.from, [])) {
      jobId = await jobFromReceipt(db, userId, m);
      if (jobId) tracked.unshift({ id: jobId, title: receiptJob(m)?.title, company: receiptJob(m)?.company ?? "", domains: [] });
    }
    if (!jobId) continue;
    if (await recordMail(db, userId, jobId, kind, m)) found++;
  }
  await db.from("mail_accounts").update({ last_uid: inbox.lastUid, last_checked_at: new Date().toISOString() }).eq("user_id", userId);
  return { found };
}

async function jobFromReceipt(db: Db, userId: string, m: { messageId: string; from: string; subject: string; text: string; receivedAt?: string }): Promise<string | null> {
  const r = receiptJob(m);
  if (!r) return null;
  const at = m.receivedAt ?? new Date().toISOString();
  const jk = r.url?.match(/jk=([a-f0-9]{16})/)?.[1];
  const key = { source: jk ? "indeed" : "email", external_id: jk ?? m.messageId.replace(/^<|>$/g, "").slice(0, 200) };
  const { data: had } = await db.from("job_posts").select("id, status").eq("user_id", userId).eq("source", key.source).eq("external_id", key.external_id).maybeSingle();
  if (had && !["new", "saved", "dismissed"].includes(had.status)) return had.id;
  const link = r.url ?? `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`rfc822msgid:${m.messageId.replace(/^<|>$/g, "")}`)}`;
  const { data } = await db
    .from("job_posts")
    .upsert(
      {
        user_id: userId,
        ...key,
        title: r.title.slice(0, 200),
        company: r.company.slice(0, 120),
        url: link,
        apply_url: link,
        status: "applied",
        status_changed_at: at,
        applied_at: at,
        applied_via: "form",
      },
      { onConflict: "user_id,source,external_id", ignoreDuplicates: false },
    )
    .select("id")
    .single();
  return data?.id ?? null;
}

// One email about a job: added to its history once, and the status moves forward.
async function recordMail(db: Db, userId: string, jobId: string, kind: ReturnType<typeof classifyMail>, m: { messageId: string; from: string; subject: string; text: string; receivedAt?: string }) {
  const { data: job } = await db.from("job_posts").select("company, status").eq("id", jobId).maybeSingle();
  if (!job) return false;
  const at = m.receivedAt ?? new Date().toISOString();
  const { error } = await db.from("application_events").insert({
    user_id: userId,
    job_id: jobId,
    kind,
    at,
    title: EVENT_TITLE[kind](job.company),
    message_id: m.messageId,
    detail: `${m.subject.slice(0, 200)}${m.text ? ` - "${snippet(m.text).slice(0, 240)}"` : ""}`,
    evidence: { from: m.from, subject: m.subject.slice(0, 300), messageId: m.messageId },
  });
  if (error) return false; // already recorded
  const next = nextStatus(job.status as Status, kind);
  const patch: Record<string, string> = {};
  if (next !== job.status) Object.assign(patch, { status: next, status_changed_at: at });
  if (kind === "confirmed") patch.confirmed_at = at;
  if (Object.keys(patch).length) await db.from("job_posts").update(patch).eq("id", jobId);
  return true;
}

// ---------- job alerts ----------

// Job-alert emails since the last look, as job posts. Null when Gmail is not connected.
export async function readJobAlerts(db: Db, userId: string, lastUid: number | null): Promise<{ lastUid: number | null; posts: JobPost[] } | null> {
  const login = await loadLogin(db, userId);
  if (!login) return null;
  const inbox = await readInbox(login, lastUid, (from) => Boolean(alertBoard(from)));
  return { lastUid: inbox.lastUid, posts: inbox.messages.flatMap((m) => parseAlert(m)) };
}

export async function markNoReply(db: Db, userId: string, now: Date) {
  const { data } = await db
    .from("applications_outbox")
    .select("job_id")
    .eq("user_id", userId)
    .eq("kind", "follow_up_2")
    .eq("status", "sent")
    .lte("sent_at", new Date(now.getTime() - 5 * 86_400_000).toISOString());
  const ids = (data ?? []).map((r) => r.job_id).filter(Boolean);
  if (ids.length) await db.from("job_posts").update({ status: "no_reply", status_changed_at: now.toISOString() }).in("id", ids).eq("status", "applied");
  // Form applications have no follow-ups: three weeks of silence counts as no reply.
  const { data: quiet } = await db
    .from("job_posts")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "applied")
    .in("applied_via", ["form", "manual"])
    .lte("applied_at", new Date(now.getTime() - 21 * 86_400_000).toISOString());
  for (const { id } of quiet ?? []) {
    await db.from("job_posts").update({ status: "no_reply", status_changed_at: now.toISOString() }).eq("id", id);
    await db
      .from("application_events")
      .insert({ user_id: userId, job_id: id, kind: "moved", title: "No reply after 3 weeks", detail: "Moved to No reply by itself. It moves back if they write to you." });
  }
}

// One pass for every connected user: replies first (so follow-ups cancel), then sends.
export async function tick(db: Db, deadline: number) {
  const { data: accounts } = await db.from("mail_accounts").select("user_id");
  const report = [];
  for (const { user_id } of accounts ?? []) {
    const replies = await checkReplies(db, user_id);
    const sends = await sendDue(db, user_id, new Date(), deadline);
    // Only for people who turned auto-apply on; it queues, it never sends straight away.
    const auto = await autoApply(db, user_id, new Date());
    await markNoReply(db, user_id, new Date());
    report.push({ replies: replies.found, sent: sends.sent, autoQueued: auto.queued, errors: sends.errors.length + (replies.error ? 1 : 0) });
  }
  return report;
}

// ---------- the morning email ----------

// Sends the "needs you" email to your own Gmail, once a day, only when something is waiting.
export async function sendDigest(db: Db, userId: string, now: Date): Promise<{ sent: boolean; items: number; error?: string }> {
  const profile = await loadProfile(db, userId);
  if (!profile?.preferences.digest) return { sent: false, items: 0 };
  const day = now.toISOString().slice(0, 10);
  const { data: done } = await db.from("alert_digests").select("day").eq("user_id", userId).eq("day", day).maybeSingle();
  if (done) return { sent: false, items: 0 };
  const login = await loadLogin(db, userId, profile.facts.person.name);
  if (!login?.tested) return { sent: false, items: 0 };
  const d = buildDigest(await gatherDigest(db, userId, now, profile.preferences.autoApply.on));
  if (!d.count && !d.study) return { sent: false, items: 0 };
  const { error } = await db.from("alert_digests").insert({ user_id: userId, day, items: d.count });
  if (error) return { sent: false, items: 0 };
  try {
    await sendMail(login, { to: login.email, subject: d.subject, text: d.text });
    return { sent: true, items: d.count };
  } catch {
    await db.from("alert_digests").delete().eq("user_id", userId).eq("day", day);
    return { sent: false, items: d.count, error: "Gmail refused the morning email." };
  }
}

// ---------- which letter format gets replies ----------

export async function shapeCounts(db: Db, userId: string) {
  const { data } = await db.from("job_posts").select("status, draft").eq("user_id", userId).not("applied_at", "is", null).limit(2000);
  return countShapes(((data ?? []) as { status: string; draft: { shape?: string } | null }[]).map((r) => ({ status: r.status, shape: r.draft?.shape ?? null })));
}

async function pickShape(db: Db, userId: string, job: JobRow, facts: Facts) {
  return nextShape({ title: job.title, company: job.company, description: job.description }, facts, await shapeCounts(db, userId));
}

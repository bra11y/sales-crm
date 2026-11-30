import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { auditHtml } from "@/lib/audit/check";
import { fetchPage } from "@/lib/audit/fetch";
import { companySite } from "@/lib/jobs/company";
import { loadProfile } from "@/lib/jobs/profile";
import { type Candidate, cityBox, hostOf, leadUrl, osmCandidates, overpassQuery, pageContacts, platformOf, WEB_ROLE } from "./extract";

// Finds companies for audit outreach and checks their home pages, a few each day.
// 1. Companies in your job list that hire for web work (they have a site and a budget).
// 2. Businesses with a website in your city, from OpenStreetMap, once a week.
// Each one is checked for accessibility problems; Shopify and WordPress sites are labelled.

const DAY = 86_400_000;
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

type Db = SupabaseClient;

async function knownHosts(db: Db, userId: string): Promise<Set<string>> {
  const { data } = await db.from("audit_prospects").select("url").eq("user_id", userId).limit(10000);
  return new Set((data ?? []).map((r) => hostOf(r.url)));
}

async function queue(db: Db, userId: string, list: Candidate[], known: Set<string>): Promise<number> {
  const rows = list
    .filter((c) => !known.has(hostOf(c.url)) && known.add(hostOf(c.url)))
    .map((c) => ({ user_id: userId, company: c.company, url: c.url, source: c.source, kind: c.kind, phone: c.phone, contact_email: c.email, note: c.note, status: "found", findings: [] }));
  for (let i = 0; i < rows.length; i += 200) await db.from("audit_prospects").upsert(rows.slice(i, i + 200), { onConflict: "user_id,url", ignoreDuplicates: true });
  return rows.length;
}

// Job-list companies hiring for web roles. A website from the post or a careful name match only.
export async function queueFromJobs(db: Db, userId: string, max = 40, deadline = Date.now() + 40_000): Promise<number> {
  const known = await knownHosts(db, userId);
  const { data } = await db
    .from("job_posts")
    .select("company, title, apply_url, company_info")
    .eq("user_id", userId)
    .order("first_seen_at", { ascending: false })
    .limit(3000);
  const seen = new Set<string>();
  const picked: { company: string; title: string; apply_url: string; website: string | null }[] = [];
  for (const j of data ?? []) {
    const name = String(j.company ?? "").trim();
    if (!name || seen.has(name.toLowerCase()) || !WEB_ROLE.test(j.title ?? "")) continue;
    seen.add(name.toLowerCase());
    picked.push({ company: name, title: j.title, apply_url: j.apply_url ?? "", website: (j.company_info as { website?: string | null } | null)?.website ?? null });
  }
  const out: Candidate[] = [];
  // Six lookups at a time, stopping at the deadline so the daily run never runs out of time.
  for (let i = 0; i < picked.length && out.length < max && Date.now() < deadline; i += 6) {
    const found = await Promise.all(
      picked.slice(i, i + 6).map(async (p) => {
        let url = leadUrl(p.website);
        if (!url) {
          const site = await companySite(p.company, p.apply_url, fetch, true).catch(() => ({ domain: null }));
          url = leadUrl(site.domain);
        }
        return url ? { p, url } : null;
      }),
    );
    for (const f of found) {
      if (!f || known.has(hostOf(f.url)) || out.some((o) => o.url === f.url)) continue;
      out.push({ company: f.p.company.slice(0, 200), url: f.url, source: "hiring", kind: "company hiring for web work", phone: null, email: null, note: `Hiring: ${f.p.title}`.slice(0, 300) });
    }
  }
  return queue(db, userId, out, known);
}

// Businesses with a website in your city. Asked once a week, to go easy on the free map servers.
export async function queueFromCity(db: Db, userId: string, city: string): Promise<{ added: number; error?: string }> {
  if (!city.trim()) return { added: 0 };
  const place = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city)}&format=json&limit=1`, { headers: { "user-agent": "sales-crm-lead-finder/1.0" }, signal: AbortSignal.timeout(15_000) })
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []);
  const box = cityBox((place as { boundingbox?: string[] }[])[0]);
  if (!box) return { added: 0, error: `"${city}" was not found as a city on the map. Check the spelling.` };
  let json: { elements?: { tags?: Record<string, string> }[] } | null = null;
  let error = "";
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "sales-crm-lead-finder/1.0" }, body: `data=${encodeURIComponent(overpassQuery(box))}`, signal: AbortSignal.timeout(45_000) });
      if (!res.ok) {
        error = `The map server answered ${res.status}.`;
        continue;
      }
      json = await res.json();
      break;
    } catch {
      error = "The map server did not answer.";
    }
  }
  if (!json) return { added: 0, error };
  const known = await knownHosts(db, userId);
  return { added: await queue(db, userId, osmCandidates(json, city), known) };
}

// Checks the next companies in the queue: the home page's problems, contacts and platform.
export async function checkFound(db: Db, userId: string, n: number, deadline: number): Promise<number> {
  const { data } = await db.from("audit_prospects").select("id, url, contact_email, phone").eq("user_id", userId).eq("status", "found").order("created_at").limit(n);
  let done = 0;
  const rows = data ?? [];
  for (let i = 0; i < rows.length && Date.now() < deadline; i += 4) {
    await Promise.all(
      rows.slice(i, i + 4).map(async (r) => {
        const page = await fetchPage(new URL(r.url)).catch(() => ({ ok: false as const, error: "The site could not be read." }));
        if (!page.ok) {
          await db.from("audit_prospects").update({ status: "not_now", note: page.error.slice(0, 300), checked_at: new Date().toISOString() }).eq("id", r.id);
          return;
        }
        const a = auditHtml(page.html);
        const c = pageContacts(page.html, page.url);
        await db
          .from("audit_prospects")
          .update({ status: "checked", score: a.score, findings: a.findings, checked_at: new Date().toISOString(), contact_email: r.contact_email ?? c.email, phone: r.phone ?? c.phone, platform: platformOf(page.html) })
          .eq("id", r.id);
        done++;
      }),
    );
  }
  return done;
}

// The daily run: keep a week of companies queued, then check today's share.
export async function findLeads(db: Db, userId: string, now = new Date(), deadline = Date.now() + 90_000): Promise<{ ok: true; queued: number; checked: number; error?: string } | { ok: false; error: string }> {
  const profile = await loadProfile(db, userId);
  if (!profile) return { ok: false, error: "Your profile could not be loaded." };
  const leads = profile.preferences.leads;
  if (!leads.on) return { ok: true, queued: 0, checked: 0 };
  const { count } = await db.from("audit_prospects").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("status", "found");
  let queued = 0;
  let error: string | undefined;
  if ((count ?? 0) < leads.perDay * 3) queued += await queueFromJobs(db, userId, leads.perDay * 2, Date.now() + (deadline - Date.now()) / 3);
  const city = leads.city || profile.preferences.cities[0] || "";
  const last = Date.parse(profile.sourceState.leads_city_at ?? "") || 0;
  if (city && (now.getTime() - last > 7 * DAY || profile.sourceState.leads_city !== city)) {
    const r = await queueFromCity(db, userId, city);
    queued += r.added;
    error = r.error;
    if (!r.error) await db.from("job_profiles").update({ source_state: { ...profile.sourceState, leads_city_at: now.toISOString(), leads_city: city } }).eq("user_id", userId);
  }
  const checked = await checkFound(db, userId, leads.perDay, deadline);
  return { ok: true, queued, checked, error };
}

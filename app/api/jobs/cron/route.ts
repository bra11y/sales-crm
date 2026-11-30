import { timingSafeEqual } from "node:crypto";
import { sendDigest, tick } from "@/lib/apply/outbox";
import { searchJobs } from "@/lib/jobs/search";
import { searchConferences } from "@/lib/conferences/search";
import { searchGrants } from "@/lib/grants/search";
import { findLeads } from "@/lib/leads/find";
import { searchScholarships } from "@/lib/scholarships/search";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { aiProviders } from "@/lib/apply/ai";
import { refreshMarket } from "@/lib/market/market";
import { dayKey } from "@/lib/motivation";
import { preparePost } from "@/lib/social/post";
import { prepareStudy, topicsFor } from "@/lib/study/topics";

export const maxDuration = 300;

function authorized(header: string | null) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request.headers.get("authorization"))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const admin = createSupabaseAdminClient();
  if (!admin) return Response.json({ error: "Database not configured" }, { status: 500 });

  // Markets first: one row for everyone, so the morning page is ready early.
  const market = await refreshMarket(admin, aiProviders(process.env, request.headers.get("x-vercel-oidc-token"))).catch((e) => ({ ok: false, error: e instanceof Error ? e.message : "failed" }));
  const study = await prepareStudy(admin as unknown as Parameters<typeof prepareStudy>[0], aiProviders(process.env, request.headers.get("x-vercel-oidc-token")), dayKey()).catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
  const post = await preparePost(admin as unknown as Parameters<typeof preparePost>[0], aiProviders(process.env, request.headers.get("x-vercel-oidc-token")), dayKey(), topicsFor(dayKey())[0]).catch((e) => ({ error: e instanceof Error ? e.message : "failed" }));
  const { data: users } = await admin.from("job_profiles").select("user_id");
  // Sends and replies first, so a slow search can never stop the day's emails going out.
  const mail = await tick(admin, Date.now() + 60_000);
  // Every account searches at the same time, so the last one is not cut off by the time limit.
  const results = await Promise.all(
    (users ?? []).map(async ({ user_id }) => {
      const r = await searchJobs(admin, user_id, "schedule").catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "failed" }));
      const s = await searchScholarships(admin, user_id, "schedule").catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "failed" }));
      const g = await searchGrants(admin, user_id).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "failed" }));
      const c = await searchConferences(admin, user_id).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "failed" }));
      // Companies for audit outreach, for people who turned the finder on.
      const l = await findLeads(admin, user_id, new Date(), Date.now() + 80_000).catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "failed" }));
      return {
        jobs: r.ok ? { added: r.added, kept: r.kept, errors: r.errors } : { error: r.error },
        scholarships: s.ok ? { added: s.added, errors: s.errors } : { error: s.error },
        grants: g.ok ? { added: g.added, errors: g.errors } : { error: g.error },
        conferences: c.ok ? { added: c.added, errors: c.errors } : { error: c.error },
        leads: l.ok ? { queued: l.queued, checked: l.checked, error: l.error } : { error: l.error },
      };
    }),
  );
  // After the night's searches and sends: one email to each person listing what needs them.
  const digests = [];
  for (const { user_id } of users ?? []) digests.push(await sendDigest(admin, user_id, new Date()));
  return Response.json({ users: results.length, market, study, post, results, mail, digests });
}

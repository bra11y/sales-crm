import { aiProviders } from "@/lib/apply/ai";
import { writeAnswers, type Question } from "@/lib/apply/answers";
import { userFromToken } from "@/lib/apply/kit";
import { loadProfile } from "@/lib/jobs/profile";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

// The extension sends the form questions it had no saved answer for; this writes answers
// from your Profile and the job post. You read them on the form before you submit.
export const maxDuration = 60;

export async function POST(request: Request) {
  const admin = createSupabaseAdminClient();
  if (!admin) return Response.json({ error: "Database not configured" }, { status: 500 });
  const userId = await userFromToken(admin, request.headers.get("authorization"));
  if (!userId) return Response.json({ error: "The connection code is wrong or was revoked." }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { job?: string; questions?: Question[] };
  const questions = (Array.isArray(body.questions) ? body.questions : [])
    .filter((x) => x && typeof x.q === "string")
    .map((x) => ({ q: x.q.slice(0, 300), long: Boolean(x.long) }))
    .slice(0, 12);
  if (!questions.length) return Response.json({ answers: [] });
  const profile = await loadProfile(admin, userId);
  if (!profile) return Response.json({ error: "Your Profile could not be loaded." }, { status: 500 });
  let job: { title: string; company: string; description: string } | null = null;
  if (body.job && /^[0-9a-f-]{36}$/i.test(body.job)) {
    const { data } = await admin.from("job_posts").select("title, company, description").eq("id", body.job).eq("user_id", userId).maybeSingle();
    job = data ? { title: data.title, company: data.company, description: data.description ?? "" } : null;
  }
  const providers = profile.preferences.ai === "off" ? [] : aiProviders(process.env, request.headers.get("x-vercel-oidc-token"));
  const answers = await writeAnswers(job, profile.facts, questions, providers);
  return Response.json({ answers }, { headers: { "cache-control": "no-store" } });
}

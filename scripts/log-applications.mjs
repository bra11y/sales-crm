// Records job applications made outside the CRM (Indeed, email) on the Applications board.
// Reads a JSON list kept outside the repo, adds or updates each job and writes its history once.
//   npm run log-applications -- ~/Documents/CV/applications.json you@x.com
//   node --env-file=.env.local scripts/log-applications.mjs <file> <email> --local
// Each item: { source, external_id, title, company, url? (built for indeed), location?, status, applied_at?, via?, note? }

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { createClient } from "@supabase/supabase-js";

const STATUSES = new Set(["saved", "applied", "replied", "interview", "offer", "rejected", "no_reply"]);
const SENT = new Set(["applied", "replied", "interview", "offer", "rejected", "no_reply"]);

function liveKeys() {
  const ref = readFileSync("supabase/.temp/project-ref", "utf8").trim();
  const keys = JSON.parse(
    execFileSync("supabase", ["projects", "api-keys", "--reveal", "--project-ref", ref, "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const secret = keys.find((k) => k.type === "secret")?.api_key;
  if (!secret) throw new Error("No secret key found. Run supabase login, then try again.");
  return { url: `https://${ref}.supabase.co`, key: secret };
}

async function main() {
  const args = process.argv.slice(2);
  const [file, email] = args.filter((a) => !a.startsWith("--"));
  if (!file || !email) throw new Error("Give the JSON file and the account email.");
  const { url, key } = args.includes("--local")
    ? { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY }
    : liveKeys();
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: list, error: usersError } = await db.auth.admin.listUsers({ perPage: 200 });
  if (usersError) throw usersError;
  const user = list.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
  if (!user) throw new Error(`No account for ${email}.`);

  const items = JSON.parse(readFileSync(file.replace(/^~/, homedir()), "utf8"));
  let added = 0;
  let events = 0;
  for (const j of items) {
    if (!STATUSES.has(j.status)) throw new Error(`Unknown status "${j.status}" for ${j.title}.`);
    const now = new Date().toISOString();
    const when = j.applied_at ?? now;
    const link = j.url ?? (j.source === "indeed" ? `https://ng.indeed.com/viewjob?jk=${j.external_id}` : "");
    if (!link.startsWith("https://")) throw new Error(`${j.title} needs a url.`);
    const row = {
      user_id: user.id,
      source: j.source,
      external_id: j.external_id,
      title: j.title,
      company: j.company,
      url: link,
      apply_url: link,
      location: j.location ?? "",
      status: j.status,
      status_changed_at: now,
      ...(SENT.has(j.status) ? { applied_at: when, applied_via: j.via ?? "form" } : {}),
    };
    const { data, error } = await db
      .from("job_posts")
      .upsert(row, { onConflict: "user_id,source,external_id" })
      .select("id")
      .single();
    if (error) throw new Error(`${j.title}: ${error.message}`);
    added++;

    const wanted = [];
    if (SENT.has(j.status))
      wanted.push({
        kind: j.via === "email" ? "sent_email" : "submitted_form",
        at: when,
        title: j.via === "email" ? `Sent by email to ${j.company}` : `Applied on ${j.source === "indeed" ? "Indeed" : j.source}`,
        detail: j.note ?? "",
      });
    if (j.status === "rejected") wanted.push({ kind: "rejected", at: now, title: "Not selected by the employer", detail: "" });
    if (j.status === "saved" && j.note) wanted.push({ kind: "moved", at: now, title: "Saved, waiting on you", detail: j.note });

    for (const e of wanted) {
      const { count } = await db
        .from("application_events")
        .select("id", { count: "exact", head: true })
        .eq("job_id", data.id)
        .eq("kind", e.kind);
      if (count) continue;
      const { error: eventError } = await db.from("application_events").insert({
        user_id: user.id,
        job_id: data.id,
        ...e,
        evidence: { page: link },
      });
      if (eventError) throw new Error(`${j.title} history: ${eventError.message}`);
      events++;
    }
  }
  console.log(`${added} jobs recorded, ${events} history entries added.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import SEED from "@/lib/apply/facts.js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { blankFacts, type Facts, hydrateFacts, ownerLeftovers, type StoredFacts, storeFacts } from "./facts.ts";
import { cleanPreferences, DEFAULT_PREFERENCES, NEW_PERSON_PREFERENCES, type Preferences, titlesFromJobs } from "./preferences.ts";

export type JobProfile = { userId: string; facts: Facts; stored: StoredFacts; preferences: Preferences; sourceState: Record<string, string>; updatedAt: string };

type Row = { user_id: string; facts: StoredFacts; preferences: unknown; source_state: Record<string, string> | null; updated_at: string };

export function toProfile(row: Row): JobProfile {
  return {
    userId: row.user_id,
    facts: hydrateFacts(row.facts),
    stored: row.facts,
    preferences: cleanPreferences(row.preferences),
    sourceState: row.source_state ?? {},
    updatedAt: row.updated_at,
  };
}

export async function currentUserId(): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

export async function loadProfile(db?: SupabaseClient, userId?: string): Promise<JobProfile | null> {
  const client = db ?? (await createSupabaseServerClient());
  const id = userId ?? (await currentUserId());
  if (!id) return null;
  const { data } = await client.from("job_profiles").select("user_id, facts, preferences, source_state, updated_at").eq("user_id", id).maybeSingle();
  const base = SEED as unknown as Facts;
  const isOwner = async () => Boolean((await client.from("workspace_members").select("role").eq("workspace_id", 1).eq("user_id", id).eq("role", "owner").maybeSingle()).data);
  if (data) {
    const row = data as Row;
    // Profiles saved before the proof and answer banks existed get them once.
    if (!row.facts.work || !row.facts.answers) {
      const owner = await isOwner();
      row.facts = { ...row.facts, work: row.facts.work ?? (owner ? base.work : []), answers: row.facts.answers ?? (owner ? base.answers : blankFacts(base).answers) };
      await client.from("job_profiles").update({ facts: row.facts }).eq("user_id", id);
    }
    // Your closing line came later: the owner gets the seed's, everyone else starts empty.
    if (row.facts.person && row.facts.person.promise === undefined) {
      row.facts = { ...row.facts, person: { ...row.facts.person, promise: (await isOwner()) ? (base.person.promise ?? "") : "" } };
      await client.from("job_profiles").update({ facts: row.facts }).eq("user_id", id);
    }
    // Fields added later (like Software and IT) are added to saved profiles once. Your own
    // edits to the other fields are kept. Only the owner gets the written summary.
    const missing = Object.keys(base.tracks).filter((t) => !row.facts.tracks?.[t]);
    if (missing.length) {
      const owner = await isOwner();
      const add = storeFacts(owner ? base : blankFacts(base)).tracks;
      // Each past job's title for the new field starts as its front-end title, which you can edit.
      const jobs = (row.facts.jobs ?? []).map((j) => ({ ...j, title: { ...Object.fromEntries(missing.map((t) => [t, j.title?.frontend ?? Object.values(j.title ?? {})[0] ?? ""])), ...j.title } }));
      row.facts = { ...row.facts, jobs, tracks: { ...row.facts.tracks, ...Object.fromEntries(missing.map((t) => [t, add[t]])) } };
      await client.from("job_profiles").update({ facts: row.facts }).eq("user_id", id);
    }
    // Accounts made from the owner's template drop what was written for the owner: field
    // headlines like "(CPACC)" that would top their CV, and the owner's skill headings.
    const leftover = ownerLeftovers(row.facts, base);
    if (leftover && !(await isOwner())) {
      row.facts = leftover;
      await client.from("job_profiles").update({ facts: row.facts }).eq("user_id", id);
    }
    // Someone who chose their own job titles but kept the owner's search words gets none of them.
    const kept = cleanPreferences(row.preferences);
    if (kept.titles.length && JSON.stringify(kept.searches) === JSON.stringify(DEFAULT_PREFERENCES.searches) && !(await isOwner())) {
      row.preferences = { ...kept, searches: [] };
      await client.from("job_profiles").update({ preferences: row.preferences }).eq("user_id", id);
    }
    // Someone who started with the owner's tech search words gets their own, once: no tech words,
    // and job titles taken from the jobs in their own Profile.
    const prefs = cleanPreferences(row.preferences);
    if (!prefs.titles.length && JSON.stringify(prefs.searches) === JSON.stringify(DEFAULT_PREFERENCES.searches) && !(await isOwner())) {
      row.preferences = { ...prefs, searches: [], wideSearch: false, boards: NEW_PERSON_PREFERENCES.boards, cities: [], bigCompanies: false, titles: titlesFromJobs(row.facts.jobs ?? []) };
      await client.from("job_profiles").update({ preferences: row.preferences }).eq("user_id", id);
    }
    return toProfile(row);
  }

  const owner = await isOwner();
  const seed = { user_id: id, facts: storeFacts(owner ? base : blankFacts(base)), preferences: owner ? DEFAULT_PREFERENCES : NEW_PERSON_PREFERENCES };
  const { data: made, error } = await client.from("job_profiles").insert(seed).select("user_id, facts, preferences, source_state, updated_at").single();
  if (error || !made) {
    console.error("job profile could not be made", error?.code, error?.message);
    return null;
  }
  return toProfile(made as Row);
}

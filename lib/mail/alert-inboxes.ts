import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobPost } from "@/lib/jobs/sources";
import { alertBoard, parseAlert } from "./alerts";
import { open, readKey, seal } from "./crypto";
import { isEmail } from "./extract";
import { readInbox, testLogin } from "./gmail";

// Extra Gmail inboxes, read only for job-alert emails. Nothing is ever sent from them.

export const MAX_INBOXES = 5;
type Result = { ok: true } | { ok: false; error: string };

export async function connectAlertInbox(db: SupabaseClient, userId: string, email: string, password: string): Promise<Result> {
  const key = readKey();
  if (!key) return { ok: false, error: "The server has no MAIL_ENCRYPTION_KEY yet, so it can't store the password safely." };
  const address = email.trim().toLowerCase();
  const secret = password.replace(/\s+/g, "");
  if (!isEmail(address)) return { ok: false, error: "Enter the full Gmail address, like name@gmail.com." };
  if (!/^[a-z]{16}$/i.test(secret)) return { ok: false, error: "An app password is 16 letters. Copy it again from that Google account." };
  const { count } = await db.from("alert_inboxes").select("id", { count: "exact", head: true }).eq("user_id", userId).neq("email", address);
  if ((count ?? 0) >= MAX_INBOXES) return { ok: false, error: `You can connect up to ${MAX_INBOXES} extra inboxes. Remove one first.` };
  const problem = await testLogin({ email: address, password: secret });
  if (problem) return { ok: false, error: problem };
  const s = seal(secret, key);
  const { error } = await db
    .from("alert_inboxes")
    .upsert({ user_id: userId, email: address, secret_ciphertext: s.ciphertext, secret_iv: s.iv, secret_tag: s.tag, connected_at: new Date().toISOString(), last_uid: null, last_error: null }, { onConflict: "user_id,email" });
  return error ? { ok: false, error: "The connection worked, but it could not be saved. Try again." } : { ok: true };
}

export async function removeAlertInbox(db: SupabaseClient, userId: string, id: string): Promise<Result> {
  const { error } = await db.from("alert_inboxes").delete().eq("user_id", userId).eq("id", id);
  return error ? { ok: false, error: "That inbox could not be removed. Try again." } : { ok: true };
}

// Job posts from every extra inbox's alert emails since its last look. One inbox failing
// never stops the others; its error is kept so Settings can show it.
export async function readAlertInboxes(db: SupabaseClient, userId: string): Promise<JobPost[]> {
  const key = readKey();
  if (!key) return [];
  const { data } = await db.from("alert_inboxes").select("id, email, secret_ciphertext, secret_iv, secret_tag, last_uid").eq("user_id", userId);
  const all = await Promise.all(
    (data ?? []).map(async (row) => {
      const now = new Date().toISOString();
      try {
        const password = open({ ciphertext: row.secret_ciphertext, iv: row.secret_iv, tag: row.secret_tag }, key);
        const inbox = await readInbox({ email: row.email, password }, row.last_uid, (from) => Boolean(alertBoard(from)));
        const posts = inbox.messages.flatMap((m) => parseAlert(m));
        await db.from("alert_inboxes").update({ last_uid: inbox.lastUid, last_checked_at: now, last_found: posts.length, last_error: null }).eq("id", row.id);
        return posts;
      } catch (e) {
        const msg = e instanceof Error ? e.message : "failed";
        await db.from("alert_inboxes").update({ last_checked_at: now, last_error: msg.slice(0, 200) }).eq("id", row.id);
        return [];
      }
    }),
  );
  return all.flat();
}

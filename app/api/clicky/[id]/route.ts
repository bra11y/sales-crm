import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const supabase = await createSupabaseServerClient();
  const { data: row } = await supabase.from("clicky_outputs").select("path").eq("id", id).maybeSingle();
  if (!row?.path) return new Response("Not found. Sign in again if this keeps happening.", { status: 404 });
  const { data } = await supabase.storage.from("clicky").createSignedUrl(row.path, 60, { download: true });
  if (!data?.signedUrl) return new Response("The file could not be loaded. Try again.", { status: 502 });
  return Response.redirect(data.signedUrl, 302);
}

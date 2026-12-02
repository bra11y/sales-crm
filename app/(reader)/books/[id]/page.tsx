import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FocusReader } from "@/components/learn/book-reader";
import { epubText } from "@/lib/learn/read-book";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const PDF = "application/pdf";
const EPUB = "application/epub+zip";
const LINK_HOURS = 4;

async function load(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const supabase = await createSupabaseServerClient();
  const { data: b } = await supabase.from("books").select("id, title, author, path, mime").eq("id", id).maybeSingle();
  if (!b?.path || (b.mime !== PDF && b.mime !== EPUB)) return null;
  return { supabase, b: b as { id: string; title: string; author: string; path: string; mime: string } };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const found = await load((await params).id);
  return { title: `${found?.b.title ?? "Reading"} · Books · Sales CRM`, robots: { index: false } };
}

export default async function ReadBook({ params }: { params: Promise<{ id: string }> }) {
  const found = await load((await params).id);
  if (!found) notFound();
  const { supabase, b } = found;
  const { data: note } = await supabase.from("notes").select("id, body").eq("book_id", b.id).maybeSingle();
  const shared = { bookId: b.id, title: b.title, author: b.author, notes: note?.body ?? "", noteId: note?.id ?? null };

  if (b.mime === PDF) {
    const store = supabase.storage.from("learning");
    const [view, save] = await Promise.all([store.createSignedUrl(b.path, LINK_HOURS * 3600), store.createSignedUrl(b.path, LINK_HOURS * 3600, { download: true })]);
    if (!view.data || !save.data)
      return (
        <FocusReader {...shared}>
          <p role="alert" className="text-danger mx-auto max-w-[40em]">
            The PDF could not be opened. Reload the page to try again.
          </p>
        </FocusReader>
      );
    return <FocusReader {...shared} pdf={{ url: view.data.signedUrl, download: save.data.signedUrl }} />;
  }

  const { data: file } = await supabase.storage.from("learning").download(b.path);
  const text = file ? (await epubText(await file.arrayBuffer())).text : "";
  const chapters = text.split(/\n{2,}/).filter((p) => p.trim());

  return (
    <FocusReader {...shared}>
      <article aria-label={b.title} className="mx-auto flex w-full max-w-[38em] flex-col gap-4 text-[17px] leading-[1.7]">
        {chapters.length ? (
          chapters.map((p, i) => (
            <p key={i} className="whitespace-pre-line">
              {p}
            </p>
          ))
        ) : (
          <p role="alert" className="text-danger">
            The text of this book could not be read. Try uploading it again.
          </p>
        )}
      </article>
    </FocusReader>
  );
}

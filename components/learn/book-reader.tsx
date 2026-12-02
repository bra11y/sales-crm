"use client";

import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import useMeasure from "react-use-measure";
import type { PDFDocumentProxy, RenderTask } from "unpdf/pdfjs";
import Button from "@/components/_ui/button";
import { saveBookNotes } from "@/app/(crm)/books/actions";
import { AREA, FIELD } from "@/components/learn/add-note";
import { LINK } from "@/components/workspace/parts";

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SAVE_AFTER = 1200;
const MAX_PAGE = 900;
const NOTES_PREF = "reader-notes-open";

type Size = { w: number; h: number };

const WIDE = "(min-width: 64rem)";
const never = () => () => {};
const onWide = (fn: () => void) => {
  const mq = window.matchMedia(WIDE);
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
};
const onFull = (fn: () => void) => {
  document.addEventListener("fullscreenchange", fn);
  return () => document.removeEventListener("fullscreenchange", fn);
};
function savedPref() {
  try {
    return localStorage.getItem(NOTES_PREF);
  } catch {
    return null;
  }
}

function PdfPage({ doc, n, width, base, root, onSeen }: { doc: PDFDocumentProxy; n: number; width: number; base: Size; root: HTMLElement | null; onSeen: (n: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(n <= 2);
  const [size, setSize] = useState<Size>(base);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el || !root) return;
    const close = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root, rootMargin: "1200px 0px" });
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && onSeen(n), { root, threshold: 0.4 });
    close.observe(el);
    seen.observe(el);
    return () => {
      close.disconnect();
      seen.disconnect();
    };
  }, [n, onSeen, root]);

  useEffect(() => {
    const c = canvas.current;
    const t = text.current;
    if (!c || !t || !width) return;
    if (!near) {
      c.width = 0;
      c.height = 0;
      t.replaceChildren();
      return;
    }
    let task: RenderTask | null = null;
    let layer: { cancel(): void } | null = null;
    let stop = false;
    (async () => {
      try {
        const page = await doc.getPage(n);
        const one = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: width / one.width });
        if (stop) return;
        setSize({ w: one.width, h: one.height });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        c.width = Math.floor(vp.width * dpr);
        c.height = Math.floor(vp.height * dpr);
        const ctx = c.getContext("2d");
        if (!ctx) throw new Error("no canvas");
        task = page.render({ canvas: c, canvasContext: ctx, viewport: vp, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
        await task.promise;
        if (stop) return;
        const { TextLayer } = await import("unpdf/pdfjs");
        t.replaceChildren();
        t.style.setProperty("--total-scale-factor", String(vp.scale));
        const tl = new TextLayer({ textContentSource: page.streamTextContent(), container: t, viewport: vp });
        layer = tl;
        await tl.render();
        setFailed(false);
      } catch (e) {
        if (!stop && (e as Error)?.name !== "RenderingCancelledException") setFailed(true);
      }
    })();
    return () => {
      stop = true;
      task?.cancel();
      layer?.cancel();
    };
  }, [doc, n, width, near]);

  return (
    <section id={`pdf-page-${n}`} tabIndex={-1} aria-label={`Page ${n} of ${doc.numPages}`} className="focus-visible:ring-ring scroll-mt-4 rounded-sm outline-none focus-visible:ring-2">
      <div ref={box} className="relative overflow-hidden rounded-sm bg-white shadow-[0_1px_3px_rgba(0,0,0,0.5)]" style={{ width, aspectRatio: `${size.w} / ${size.h}` }}>
        <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 block size-full" />
        <div ref={text} className="textLayer" />
        {failed && (
          <p role="alert" className="absolute inset-x-4 top-4 rounded-lg bg-[#2a0f0f] p-3 text-[14px] text-white">
            Page {n} could not be shown. Scroll away and back to try again.
          </p>
        )}
      </div>
      <p aria-hidden="true" className="text-soft pt-1.5 text-center text-[13px] tabular-nums">
        {n}
      </p>
    </section>
  );
}

function usePdf(url: string | undefined) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [base, setBase] = useState<Size>({ w: 612, h: 792 });
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!url) return;
    let gone = false;
    let made: PDFDocumentProxy | null = null;
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error("fetch");
        const { getDocumentProxy } = await import("unpdf");
        made = await getDocumentProxy(new Uint8Array(await res.arrayBuffer()));
        const first = (await made.getPage(1)).getViewport({ scale: 1 });
        if (gone) return made.loadingTask.destroy();
        setBase({ w: first.width, h: first.height });
        setDoc(made);
      } catch (e) {
        if (gone) return;
        setProblem(
          (e as Error)?.name === "PasswordException"
            ? "This PDF is locked with a password, so it cannot be shown here. Download it to open it."
            : "The PDF could not be opened. Reload the page. If it still fails, download it or upload it again.",
        );
      }
    })();
    return () => {
      gone = true;
      made?.loadingTask.destroy();
    };
  }, [url]);

  return { doc, base, problem };
}

function BookNotes({ bookId, title, initial, noteId: firstNoteId, page, open, onClose }: { bookId: string; title: string; initial: string; noteId: string | null; page?: number; open: boolean; onClose: () => void }) {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [noteId, setNoteId] = useState(firstNoteId);
  const [state, setState] = useState<"idle" | "waiting" | "saving" | "saved">("idle");
  const [savedAt, setSavedAt] = useState("");
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");
  const last = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = useCallback(
    async (announce = false) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const body = area.current?.value ?? "";
      if (body === last.current) {
        setState((s) => (s === "waiting" ? "saved" : s));
        if (announce) setSaid("Your notes are saved.");
        return;
      }
      setState("saving");
      const r = await saveBookNotes(bookId, body);
      if (!r.ok) {
        setState("idle");
        setProblem(r.error);
        return;
      }
      last.current = body;
      setProblem("");
      setNoteId(r.noteId);
      setState("saved");
      setSavedAt(new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
      if (announce) setSaid("Your notes are saved.");
    },
    [bookId],
  );

  useEffect(() => {
    const flush = () => document.visibilityState === "hidden" && save();
    document.addEventListener("visibilitychange", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      if (timer.current) save();
    };
  }, [save]);

  function typed() {
    setState("waiting");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save(), SAVE_AFTER);
  }

  function addPage() {
    const el = area.current;
    if (!el || !page) return;
    const at = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, at);
    const mark = `${before && !before.endsWith("\n") ? "\n" : ""}[Page ${page}] `;
    el.setRangeText(mark, at, el.selectionEnd ?? at, "end");
    el.focus();
    typed();
  }

  function key(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (timer.current) save();
    onClose();
  }

  const shown = state === "saving" ? "Saving…" : state === "waiting" ? "Not saved yet" : state === "saved" ? `Saved at ${savedAt}` : initial ? "Saved" : "";
  const shownClass = open ? "flex" : "hidden";

  return (
    <aside
      id="book-notes"
      aria-labelledby={`${id}-h`}
      onKeyDown={key}
      className={`${shownClass} bg-background fixed inset-x-0 bottom-0 z-20 h-[55dvh] flex-col gap-3 rounded-t-2xl border-t border-white/10 p-4 shadow-[0_-8px_24px_rgba(0,0,0,0.5)] lg:static lg:h-auto lg:w-[24em] lg:shrink-0 lg:rounded-none lg:border-t-0 lg:border-l lg:shadow-none`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id={`${id}-h`} className="text-[17px] font-semibold tracking-[-0.01em]">
          Your notes
        </h2>
        <Button variant="ghost" size="md" className="h-11 rounded-xl px-3" onClick={onClose}>
          Hide notes
        </Button>
      </div>
      <label htmlFor={`${id}-body`} className="sr-only">
        Your notes on {title}
      </label>
      <textarea
        ref={area}
        id={`${id}-body`}
        defaultValue={initial}
        onInput={typed}
        onBlur={() => timer.current && save()}
        maxLength={50_000}
        aria-describedby={`${id}-hint${problem ? ` ${id}-err` : ""}`}
        aria-invalid={problem ? true : undefined}
        placeholder="What stood out on this page?"
        className={`${AREA} min-h-0 flex-1 resize-none`}
      />
      {problem && (
        <p id={`${id}-err`} role="alert" className="text-danger text-[14px]">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {page ? (
          <Button variant="secondary" size="md" className="h-11 rounded-xl px-3" onClick={addPage}>
            Add page {page}
            <span className="sr-only"> to your notes</span>
          </Button>
        ) : null}
        <Button variant="ghost" size="md" className="h-11 rounded-xl px-3" aria-disabled={state === "saving"} onClick={() => state !== "saving" && save(true)}>
          Save
        </Button>
        <span className="text-soft text-[13px]">{shown}</span>
        {noteId && (
          <Link href={`/notes/${noteId}`} className={`${LINK} ml-auto inline-flex min-h-11 items-center text-[14px]`}>
            Open in Notes
          </Link>
        )}
      </div>
      <p id={`${id}-hint`} className="sr-only">
        Saved as you type. Your notes also show on the Notes page.
      </p>
      <p role="status" aria-live="polite" className="sr-only">
        {said}
      </p>
    </aside>
  );
}

export function FocusReader({
  bookId,
  title,
  author,
  notes,
  noteId,
  pdf,
  children,
}: {
  bookId: string;
  title: string;
  author: string;
  notes: string;
  noteId: string | null;
  pdf?: { url: string; download: string };
  children?: ReactNode;
}) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [main, setMain] = useState<HTMLElement | null>(null);
  const [measure, bounds] = useMeasure();
  const { doc, base, problem } = usePdf(pdf?.url);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);
  const [said, setSaid] = useState("");
  const [chosen, setChosen] = useState<boolean | null>(null);
  const wide = useSyncExternalStore(onWide, () => window.matchMedia(WIDE).matches, () => false);
  const pref = useSyncExternalStore(never, savedPref, () => null);
  const canFull = useSyncExternalStore(never, () => Boolean(document.fullscreenEnabled), () => false);
  const full = useSyncExternalStore(onFull, () => Boolean(document.fullscreenElement), () => false);
  const open = chosen ?? (pref ? pref === "1" : wide);

  function showNotes(next: boolean) {
    setChosen(next);
    try {
      localStorage.setItem(NOTES_PREF, next ? "1" : "0");
    } catch {}
    if (next) requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("#book-notes textarea")?.focus());
    else toggle.current?.focus();
  }

  async function fullScreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setSaid("Full screen is not available in this browser.");
    }
  }

  const seen = useCallback((n: number) => setCurrent(n), []);
  const fit = Math.min(Math.max(200, bounds.width), MAX_PAGE);
  const width = Math.floor(fit * zoom);
  const total = doc?.numPages ?? 0;
  const zi = ZOOMS.indexOf(zoom);

  function go(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const n = Math.round(Number(new FormData(e.currentTarget).get("page")));
    if (!total || !(n >= 1 && n <= total)) return setSaid(`Choose a page from 1 to ${total}.`);
    const el = document.getElementById(`pdf-page-${n}`);
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
    setSaid(`Page ${n} of ${total}.`);
  }

  function zoomTo(z: number) {
    setZoom(z);
    setSaid(`Zoom ${Math.round(z * 100)}%.`);
  }

  return (
    <div className="bg-background flex h-dvh flex-col">
      <a
        href="#main"
        className="bg-background text-foreground focus-visible:ring-ring sr-only z-50 rounded-md px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus-visible:ring-2"
      >
        Skip to the book
      </a>
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-white/10 px-2 py-1.5 sm:px-3">
        <Link href="/books?view=yours" className="text-soft hover:text-foreground focus-visible:ring-ring inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-2 text-[14px] outline-none focus-visible:ring-2">
          <span aria-hidden="true">←</span>
          <span className="sr-only">Back to your books</span>
          <span aria-hidden="true" className="max-sm:hidden">
            Your books
          </span>
        </Link>
        <div className="flex min-w-0 flex-1 flex-col px-1">
          <h1 className="truncate text-[15px] leading-tight font-semibold">{title}</h1>
          {author && <p className="text-soft truncate text-[12px] leading-tight max-sm:hidden">{author}</p>}
        </div>

        {pdf && (
          <div className="order-last flex w-full items-center justify-between gap-2 border-t border-white/10 pt-1 md:order-none md:w-auto md:justify-start md:border-0 md:pt-0">
            <form onSubmit={go} className="flex items-center gap-1.5">
              <label htmlFor={`${id}-page`} className="text-soft text-[14px]">
                Page
              </label>
              <input id={`${id}-page`} name="page" type="number" inputMode="numeric" min={1} max={total || undefined} key={current} defaultValue={current} className={`${FIELD} h-11 w-16 px-2 text-center tabular-nums`} />
              <span className="text-soft text-[14px] whitespace-nowrap tabular-nums">of {total || "…"}</span>
              <Button type="submit" variant="ghost" size="md" className="h-11 rounded-xl px-3">
                Go
              </Button>
            </form>
            <div className="flex items-center" role="group" aria-label="Zoom">
              <Button variant="ghost" size="md" className="h-11 min-w-11 rounded-xl px-3" aria-disabled={zi <= 0} onClick={() => zi > 0 && zoomTo(ZOOMS[zi - 1])}>
                <span aria-hidden="true">−</span>
                <span className="sr-only">Zoom out</span>
              </Button>
              <Button variant="ghost" size="md" className="h-11 rounded-xl px-1.5 tabular-nums" onClick={() => zoomTo(1)}>
                {Math.round(zoom * 100)}%<span className="sr-only">, fit to width</span>
              </Button>
              <Button variant="ghost" size="md" className="h-11 min-w-11 rounded-xl px-3" aria-disabled={zi >= ZOOMS.length - 1} onClick={() => zi < ZOOMS.length - 1 && zoomTo(ZOOMS[zi + 1])}>
                <span aria-hidden="true">+</span>
                <span className="sr-only">Zoom in</span>
              </Button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1">
          <Button
            ref={toggle}
            variant={open ? "secondary" : "ghost"}
            size="md"
            className="h-11 rounded-xl px-3"
            aria-expanded={open}
            aria-controls="book-notes"
            onClick={() => showNotes(!open)}
          >
            Notes
          </Button>
          {canFull && (
            <Button variant="ghost" size="md" className="h-11 rounded-xl px-3 max-sm:hidden" onClick={fullScreen}>
              {full ? "Exit full screen" : "Full screen"}
            </Button>
          )}
          {pdf && (
            <a href={pdf.download} className="text-soft hover:text-foreground focus-visible:ring-ring inline-flex min-h-11 items-center rounded-lg px-2 text-[14px] outline-none focus-visible:ring-2 max-md:hidden">
              Download<span className="sr-only"> {title}</span>
            </a>
          )}
        </div>
        <p role="status" aria-live="polite" className="sr-only">
          {said}
        </p>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <main ref={setMain} id="main" tabIndex={-1} className={`min-w-0 flex-1 overflow-auto outline-none ${open ? "max-lg:pb-[55dvh]" : ""}`}>
          {pdf ? (
            <div className="px-3 py-4 sm:px-6 sm:py-6">
              <div ref={measure} className="w-full" />
              {problem ? (
                <p role="alert" className="text-danger mx-auto max-w-[40em]">
                  {problem}
                </p>
              ) : !doc ? (
                <p role="status" className="text-soft text-center">
                  Opening the PDF…
                </p>
              ) : (
                <div className="mx-auto flex w-max min-w-full flex-col items-center gap-4">
                  <h2 className="sr-only">{title}, PDF</h2>
                  {Array.from({ length: total }, (_, i) => (
                    <PdfPage key={i + 1} doc={doc} n={i + 1} width={width} base={base} root={main} onSeen={seen} />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="px-4 py-8 sm:px-8">{children}</div>
          )}
        </main>
        <BookNotes bookId={bookId} title={title} initial={notes} noteId={noteId} page={pdf ? current : undefined} open={open} onClose={() => showNotes(false)} />
      </div>
    </div>
  );
}

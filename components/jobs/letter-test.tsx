import type { ShapeCount } from "@/lib/apply/compose";

const NAMES: Record<string, string> = {
  note: "Your own note",
  short: "Short note",
  classic: "Hook, why them, proof",
  match: "Their needs, your proof",
  problem: "Their problem first",
};

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "–");

export default function LetterTest({ counts }: { counts: ShapeCount }) {
  const rows = Object.entries(counts);
  const sent = rows.reduce((n, [, c]) => n + c.sent, 0);
  const best = rows.filter(([, c]) => c.sent >= 5).sort((a, b) => b[1].positive / b[1].sent - a[1].positive / a[1].sent)[0];
  return (
    <section aria-labelledby="letter-test" className="flex flex-col gap-3">
      <h2 id="letter-test" className="text-[20px] font-semibold">
        Which letter gets replies
      </h2>
      <p className="text-soft text-[15px] leading-normal">
        Each new application uses the letter format with the fewest sends so far, so every format gets a fair test. A reply counts when an employer writes back, even to say no.
      </p>
      {sent === 0 ? (
        <p className="text-[15px] leading-normal">No tested letters sent yet. The counts start with your next application.</p>
      ) : (
        <>
          <table className="w-full text-left text-[14px]">
              <caption className="sr-only">Sends and replies for each letter format</caption>
              <thead className="text-soft">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Format</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Sent</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Any reply</th>
                  <th scope="col" className="py-2 text-right font-medium">Good reply</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {rows.map(([k, c]) => (
                  <tr key={k} className="border-t border-white/10">
                    <th scope="row" className="py-2 pr-3 font-medium">{NAMES[k] ?? k}</th>
                    <td className="py-2 pr-3 text-right">{c.sent}</td>
                    <td className="py-2 pr-3 text-right">
                      {c.replies} ({pct(c.replies, c.sent)})
                    </td>
                    <td className="py-2 text-right">
                      {c.positive} ({pct(c.positive, c.sent)})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          <p className="text-[15px] leading-normal">
            {best ? `So far, "${NAMES[best[0]] ?? best[0]}" gets the most good replies.` : "A format needs at least 5 sends before it can be called a winner."}
          </p>
        </>
      )}
    </section>
  );
}

// A short cold email in the user's own style: it opens with the one clearest problem found on
// the company's home page, says plainly what the user does, asks for one small paid fix, and
// ends with their promise. It goes to Gmail Drafts: you read it, and you send it yourself.

import type { Finding } from "./check.ts";

export type Person = {
  name: string;
  brand?: string;
  portfolio?: string;
  cpacc?: string;
  promise?: string;
  a11y?: boolean;
  figma?: boolean;
  builds?: string[];
};

// The last sentence of your closing line, like "I promise you'll smile back at this decision."
const lastSentence = (s = "") =>
  (s.trim().match(/[^.!?]+[.!?]+\s*$/)?.[0] ?? "").trim();
export type PitchKind = "client" | "job" | "support" | "partner";

const s = (n: number, one: string, many: string) => (n === 1 ? one : many);

// What the problem does to a real person, and a short version for the subject line.
function plainly(f: Finding): { line: string; short: string } {
  const n = f.count;
  switch (f.id) {
    case "alt":
      return {
        line: `${n} ${s(n, "image has", "images have")} no alt text, so a screen reader user hears the file name, or nothing.`,
        short: `${n} ${s(n, "image", "images")} a screen reader can't describe`,
      };
    case "labels":
      return {
        line: `${n} form ${s(n, "field has", "fields have")} no label, so a screen reader user lands on a box and isn't told what to type.`,
        short: `${n} form ${s(n, "field", "fields")} with no label`,
      };
    case "names":
      return {
        line: `${n} ${s(n, "link or button has", "links or buttons have")} no name, so a screen reader just says "button" and people can't tell what it does.`,
        short: `${n} ${s(n, "button", "buttons")} a screen reader can't name`,
      };
    case "zoom":
      return {
        line: "The page blocks pinch-zoom on phones, so people with low vision can't make the text bigger.",
        short: "pinch-zoom is blocked on phones",
      };
    case "lang":
      return {
        line: "The page doesn't say what language it's in, so screen readers may read it with the wrong accent.",
        short: "the page doesn't say its language",
      };
    case "title":
      return {
        line: "The page has no title, so the browser tab and screen readers have nothing to announce.",
        short: "the page has no title",
      };
    case "h1":
      return {
        line: "There's no main heading, and screen reader users jump between headings to find their way.",
        short: "no main heading",
      };
    case "skips":
      return {
        line: "The heading levels skip, so screen reader users lose track of how the page is laid out.",
        short: "heading levels skip",
      };
    case "autoplay":
      return {
        line: "Sound starts on its own and talks over a screen reader.",
        short: "sound plays by itself",
      };
    default:
      return { line: `${f.title}. ${f.detail}`, short: f.title.toLowerCase() };
  }
}

// The plain barriers people meet on many sites. It never points at the reader's own site.
const BARRIER: Record<string, string> = {
  names: "unlabelled buttons",
  labels: "form fields without clear instructions",
  alt: "images without proper alternative text",
};

const list = (xs: string[]) =>
  xs.length < 2
    ? xs.join("")
    : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`;

// A warm, formal offer of help: the barriers people face, what you do, one small task, your portfolio.
// No sales lines, no budget, and nothing about what is wrong or unfinished on their site.
export function supportEmail(
  company: string,
  findings: Finding[],
  me: Person,
  contactName = "",
): { subject: string; body: string } {
  const hello = contactName
    ? `Dear ${contactName.split(/\s+/)[0]},`
    : "Dear Team,";
  const seen = findings.map((f) => BARRIER[f.id]).filter(Boolean);
  const barriers = [...new Set([...seen, ...Object.values(BARRIER)])].slice(
    0,
    3,
  );
  const build = me.builds?.length
    ? `build responsive designs${me.figma ? " from Figma" : ""} in ${list(me.builds)}`
    : "";
  const what = me.a11y
    ? `Improving web accessibility is my main focus. I audit websites using screen readers and keyboard navigation, resolve accessibility issues in code${build ? `, and ${build}` : ""}.`
    : `I ${build || "build and improve websites"}, and I fix problems in the code.`;
  const body = [
    hello,
    "",
    `Many people with disabilities face barriers on the web, such as ${list(barriers)} for screen reader users.`,
    "",
    what,
    "",
    `I would love to support ${company}'s work. If you have a small website task available, I would welcome the opportunity to complete it and demonstrate the value I can bring to your team. I consistently deliver high-quality work on time.`,
    "",
    ...(me.portfolio
      ? [`You can view my portfolio here: ${me.portfolio}`, ""]
      : []),
    "Best regards,",
    me.name,
  ];
  return {
    subject: `Supporting ${company}'s work on accessibility`,
    body: body.join("\n"),
  };
}

const PROBLEM: Record<string, (n: number) => string> = {
  names: (n) =>
    `${n} ${s(n, "button a screen reader can't name", "buttons a screen reader can't name")}`,
  labels: (n) => `${n} form ${s(n, "field", "fields")} with no label`,
  alt: (n) => `${n} ${s(n, "image", "images")} with no alt text`,
  zoom: () => "pinch-zoom blocked on phones",
  lang: () => "no language set on the page",
};

export function partnerEmail(
  company: string,
  findings: Finding[],
  me: Person,
  contactName = "",
): { subject: string; body: string } {
  const hello = contactName
    ? `Dear ${contactName.split(/\s+/)[0]},`
    : `Dear ${company} Team,`;
  const found = findings
    .filter((f) => PROBLEM[f.id])
    .slice(0, 2)
    .map((f) => PROBLEM[f.id](f.count));
  const fix = found.length
    ? [
        `While reading your website, I found ${list(found)}. I would like to fix ${found.length === 1 && findings[0]?.count === 1 ? "it" : "them"} for you at no cost, as a thank-you for the work you do.`,
        "",
      ]
    : [];
  const body = [
    hello,
    "",
    `I build and test websites so that disabled people can use them. I want people with lived experience to shape that work, not only check it at the end.`,
    "",
    ...fix,
    `I am looking for disabled people to test websites with me, using the tools they use every day. Every tester is paid for their time. Could ${company} help me reach members who might be interested, and advise me on fair pay and accessible consent?`,
    "",
    "I would be glad to start with a short call.",
    "",
    ...(me.portfolio ? [`You can see my work here: ${me.portfolio}`, ""] : []),
    "Best regards,",
    me.name,
  ];
  return {
    subject: `Paid website testing with ${company}'s members`,
    body: body.join("\n"),
  };
}

export function pitch(
  company: string,
  site: string,
  findings: Finding[],
  me: Person,
  contactName = "",
  kind: PitchKind = "client",
): { subject: string; body: string } {
  if (kind === "support")
    return supportEmail(company, findings, me, contactName);
  if (kind === "partner")
    return partnerEmail(company, findings, me, contactName);
  const host = site.replace(/^https?:\/\/(www\.)?/, "").replace(/\/.*$/, "");
  const [top, ...rest] = findings;
  const { line, short } = plainly(top);
  const hello = contactName
    ? `Hi ${contactName.split(/\s+/)[0]},`
    : `Hi ${company} team,`;
  const more = rest.length
    ? ` I found ${rest.length} other ${s(rest.length, "issue", "issues")} too.`
    : "";
  const how = me.a11y
    ? "I test websites with a keyboard and a screen reader, then fix the code"
    : "I find and fix problems like this in the code";
  const who =
    kind === "job"
      ? `That's the work I do. ${how}.`
      : `That's my work. ${how}${me.brand ? `, through ${me.brand}` : ""}.`;
  const close = lastSentence(me.promise);
  const ask =
    kind === "job"
      ? `${me.promise ? "Unconventional as it may seem, let" : "Let"} me fix this one issue as a small paid task. If you like the result, let's talk about a role on your team.${close ? ` ${close}` : ""}`
      : `${me.promise ? "Unconventional as it may seem, let" : "Let"} me fix this one first, at a budget that works for you.${close ? ` ${close}` : ""}`;
  const body = [
    hello,
    "",
    `I looked at the code of ${host}'s home page. ${line}${more} Most visitors would never notice, but some people can't get past it.`,
    "",
    who,
    "",
    ask,
    "",
    ...(me.portfolio ? [`My work: ${me.portfolio}`, ""] : []),
    "Best regards,",
    me.name,
    "",
    "If this isn't useful, reply \"no\" and I won't write again.",
  ];
  return { subject: `${host}: ${short}`, body: body.join("\n") };
}

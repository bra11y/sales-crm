// Answers for the form questions that have no saved answer ("Why do you want to work here?",
// "Tell us about a project you're proud of"). Written only from your Profile and the job post.
// Questions about pay, visas, the law or who you are always stay for you to answer.

import type { Facts } from "../jobs/facts.ts";
import { ask, type Provider } from "./ai.ts";

type Fetcher = typeof fetch;
export type Question = { q: string; long: boolean };
export type Answer = { q: string; a: string };

// Never written for you: the answer has to be yours, and a wrong one can cost the job.
export const SENSITIVE =
  /salary|compensation|\bpay\b|rate|expected|visa|sponsor|authori[sz]ed|right to work|work permit|citizen|nationality|gender|sex\b|race|ethnic|veteran|disabilit|criminal|convict|\bage\b|birth|pronoun|religio|notice period|start date|availab|reference|password|social security|ssn|national id|passport|bank|relocat|clearance|consent|agree|signature|legal name|how did you hear/i;

// A box that asks something worth writing, not a name or a number.
export function isOpenQuestion(label: string): boolean {
  const l = label.trim();
  if (l.length < 12 || SENSITIVE.test(l)) return false;
  return /\?|\b(why|what|how|describe|tell us|tell me|explain|share|example|experience with|interest|motivat|proud|approach|anything else|additional information|cover letter)\b/i.test(l);
}

function profileText(facts: Facts): string {
  const p = facts.person;
  const skills = (facts.skills ?? [])
    .filter((g) => g.items.length)
    .map((g) => `${g.group}: ${g.items.map((s) => s.label).join(", ")}`)
    .join("\n");
  const work = (facts.work ?? []).map((w) => `- ${w.title}: ${w.what} ${w.result}`.trim()).join("\n");
  const jobs = (facts.jobs ?? [])
    .map((j) => `- ${Object.values(j.title ?? {}).find(Boolean) ?? ""} at ${j.org} (${j.dates}): ${j.bullets.map((b) => b.text).join(" ")}`)
    .join("\n");
  return [`Name: ${p.name ?? ""}`, p.location ? `Based in: ${p.location}` : "", p.portfolio ? `Portfolio: ${p.portfolio}` : "", `Skills:\n${skills}`, jobs ? `Roles:\n${jobs}` : "", work ? `Work done:\n${work}` : ""]
    .filter(Boolean)
    .join("\n\n")
    .slice(0, 5000);
}

export function buildAnswerPrompt(job: { title: string; company: string; description: string } | null, facts: Facts, questions: Question[]) {
  const system = [
    "You answer job application form questions for the applicant, in the first person.",
    "Use ONLY facts from the applicant profile. Never invent employers, numbers, dates, degrees or tools.",
    "If the profile has nothing true to say for a question, answer with an empty string.",
    "Plain words, active voice, short sentences. No em dashes, no buzzwords, no flattery.",
    "A short box gets one line. A long box gets 2 to 4 sentences, under 90 words.",
    'Reply with JSON only: {"answers": ["answer to question 1", "answer to question 2", ...]} in the same order.',
  ].join(" ");
  const user = [
    job ? `Job: ${job.title} at ${job.company}\n\nPost:\n${job.description.slice(0, 3000)}` : "No job post: answer for a general application.",
    `Applicant profile:\n${profileText(facts)}`,
    `Questions:\n${questions.map((x, i) => `${i + 1}. [${x.long ? "long box" : "short box"}] ${x.q}`).join("\n")}`,
  ].join("\n\n");
  return { system, user };
}

// Keeps an answer only when it is safe to put in the box as it is.
export function cleanAnswer(a: unknown, long: boolean): string {
  if (typeof a !== "string") return "";
  const t = a.replace(/—/g, ", ").trim();
  if (!t || /\[[^\]]*\]|lorem|as an ai|i'?m an ai/i.test(t)) return "";
  if (!long && (t.includes("\n") || t.length > 200)) return "";
  return t.slice(0, 1200);
}

export async function writeAnswers(job: { title: string; company: string; description: string } | null, facts: Facts, questions: Question[], providers: Provider[], fetcher: Fetcher = fetch): Promise<Answer[]> {
  const asked = questions.filter((x) => isOpenQuestion(x.q)).slice(0, 8);
  if (!asked.length || !providers.length) return [];
  const { system, user } = buildAnswerPrompt(job, facts, asked);
  for (const p of providers) {
    try {
      const text = await ask(p, system, user, fetcher, 900, 0.3);
      const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { answers?: unknown[] };
      if (!Array.isArray(json.answers)) continue;
      return asked.map((x, i) => ({ q: x.q, a: cleanAnswer(json.answers![i], x.long) })).filter((x) => x.a);
    } catch {
      continue;
    }
  }
  return [];
}
